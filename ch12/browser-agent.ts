// browser-agent.ts
// A computer-use agent in one file: it operates a small simulated web app
// through an accessibility snapshot, grounds every action to an element
// reference, verifies the effect of each action, and recovers from the two
// failures that dominate real browser automation: a modal that appears
// uninvited, and an element reference that goes stale after a re-render.
//
// The page is simulated so the program runs offline and deterministically.
// The agent code only ever sees snapshots and refs, never the page object:
// swap FakePage for a Playwright or CDP driver exposing the same two
// operations (snapshot, act) and the agent does not change.
//
// Run:  node browser-agent.ts

// ------------------------------------------------------------------- page

interface A11yNode {
  ref: string;      // stable only until the next render; that is the point
  role: string;     // textbox, button, combobox, dialog, status...
  name: string;     // the accessible name a screen reader would announce
  value?: string;
}

class StaleRefError extends Error {}
class BlockedError extends Error {}

class FakePage {
  private renderCount = 0;
  private modalOpen = false;
  private modalShown = false;
  private submitted: string | null = null;
  private fields = { amount: "", category: "" };
  private refs = new Map<string, string>(); // logical key -> current ref

  private ref(key: string): string {
    if (!this.refs.has(key)) this.refs.set(key, `e${++this.renderCount}`);
    return this.refs.get(key)!;
  }

  private rerender(): void {
    // A re-render invalidates every ref, exactly like a real framework
    // rebuilding the DOM subtree. Agents that cache refs break here.
    this.refs.clear();
  }

  snapshot(): A11yNode[] {
    const nodes: A11yNode[] = [
      { ref: this.ref("amount"), role: "textbox", name: "Amount", value: this.fields.amount },
      { ref: this.ref("category"), role: "combobox", name: "Category", value: this.fields.category },
      { ref: this.ref("submit"), role: "button", name: "Submit expense" },
    ];
    if (this.modalOpen) {
      nodes.push({ ref: this.ref("dismiss"), role: "button", name: "Dismiss" });
      nodes.push({ ref: this.ref("dialog"), role: "dialog", name: "Session notice: your session will expire soon" });
    }
    if (this.submitted) nodes.push({ ref: this.ref("status"), role: "status", name: this.submitted });
    return nodes;
  }

  act(ref: string, action: "click" | "type" | "select", value?: string): void {
    const current = this.snapshot();
    const node = current.find((n) => n.ref === ref);
    if (!node) throw new StaleRefError(`ref ${ref} is no longer on the page`);
    if (this.modalOpen && node.role !== "dialog" && node.name !== "Dismiss") {
      throw new BlockedError(`a dialog is open and blocks "${node.name}"`);
    }
    if (node.role === "textbox" && action === "type") this.fields.amount = value ?? "";
    if (node.role === "combobox" && action === "select") this.fields.category = value ?? "";
    if (node.name === "Dismiss" && action === "click") {
      this.modalOpen = false;
      this.rerender(); // dismissing the modal re-renders the form
    }
    if (node.name === "Submit expense" && action === "click") {
      if (!this.modalOpen && !this.modalShown && this.fields.amount === "84.20") {
        // The first real submit attempt triggers the session modal,
        // the way real enterprise apps interrupt at the worst moment.
        this.modalOpen = true;
        this.modalShown = true;
        this.rerender();
        return;
      }
      if (this.fields.amount && this.fields.category) {
        this.submitted = `Expense submitted: $${this.fields.amount}, ${this.fields.category}`;
      }
    }
  }
}

// ------------------------------------------------------------------ agent

interface Step {
  action: string;
  detail: string;
  outcome: string;
}

class BrowserAgent {
  private steps: Step[] = [];
  private page: FakePage;
  constructor(page: FakePage) {
    this.page = page;
  }

  // Grounding: turn a human description ("the Amount box") into one element
  // reference from a FRESH snapshot. Refs are never reused across actions,
  // because any action may re-render the page.
  private ground(role: string, nameIncludes: string): A11yNode {
    const snap = this.page.snapshot();
    const hit = snap.find((n) => n.role === role && n.name.includes(nameIncludes));
    if (!hit) throw new Error(`grounding failed: no ${role} named "${nameIncludes}"`);
    return hit;
  }

  private record(action: string, detail: string, outcome: string): void {
    this.steps.push({ action, detail, outcome });
    console.log(`  ${action.padEnd(10)} ${detail.padEnd(46)} ${outcome}`);
  }

  // One verified action: ground, act, re-snapshot, confirm the world changed
  // the way the action intended. Recovery lives here, not in the planner:
  // a dialog gets dismissed, a stale ref gets re-grounded, and both are
  // bounded so recovery cannot loop forever.
  do(role: string, name: string, action: "click" | "type" | "select", value: string | undefined, verify: (s: A11yNode[]) => boolean, intent: string): void {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const node = this.ground(role, name);
      try {
        this.page.act(node.ref, action, value);
      } catch (err) {
        if (err instanceof BlockedError) {
          this.record("recover", "dialog is blocking the page", "dismissing it first");
          const dismiss = this.ground("button", "Dismiss");
          this.page.act(dismiss.ref, "click");
          continue;
        }
        if (err instanceof StaleRefError) {
          this.record("recover", `ref ${node.ref} went stale`, "re-grounding from a fresh snapshot");
          continue;
        }
        throw err;
      }
      const after = this.page.snapshot();
      if (verify(after)) {
        this.record(action, intent, "verified");
        return;
      }
      this.record(action, intent, "effect not visible yet, checking again");
    }
    throw new Error(`action failed after bounded retries: ${intent}`);
  }

  run(): string {
    console.log("== Task: submit an expense of $84.20 in category Meals");
    this.do("textbox", "Amount", "type", "84.20",
      (s) => s.some((n) => n.name === "Amount" && n.value === "84.20"),
      "type 84.20 into Amount");
    this.do("combobox", "Category", "select", "Meals",
      (s) => s.some((n) => n.name === "Category" && n.value === "Meals"),
      "select Meals in Category");
    this.do("button", "Submit expense", "click", undefined,
      (s) => s.some((n) => n.role === "status"),
      "click Submit expense");
    const status = this.page.snapshot().find((n) => n.role === "status");
    return status?.name ?? "no confirmation appeared";
  }
}

// ------------------------------------------------------------------- demo

const agent = new BrowserAgent(new FakePage());
console.log(`\nResult: ${agent.run()}`);
console.log("\nWhat just happened, in order: the form filled and verified, the first");
console.log("submit raised a session dialog, the agent dismissed it (which re-rendered");
console.log("the form and invalidated every ref), re-grounded Submit from a fresh");
console.log("snapshot, clicked again, and verified the confirmation before reporting.");
