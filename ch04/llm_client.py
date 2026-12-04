"""Chapter 4: Working With LLMs. A small production-style LLM client.

Pure Python 3 standard library only. Runs fully offline.
The MockProvider simulates a real provider so you can learn the
client patterns (structured output, validation, repair retries,
tool calling, token and cost accounting) without any API key.

Run:  python3 llm_client.py
"""
import json
import re
import time
from dataclasses import dataclass, field


# Example prices only. Not a quote from any provider.
# USD per 1,000 tokens.
EXAMPLE_PRICES = {
    "mock-1": {"input": 0.003, "output": 0.015},
}


def count_tokens(text):
    """Rough token estimate: about 4 characters per token."""
    if not text:
        return 0
    return max(1, (len(text) + 3) // 4)


@dataclass
class Message:
    role: str
    content: str = ""
    tool_call: dict = None
    tool_call_id: str = ""
    name: str = ""


@dataclass
class Completion:
    text: str = ""
    tool_call: dict = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    model: str = "mock-1"
    finish_reason: str = "stop"


class Provider:
    """Interface every provider must implement."""

    def complete(self, messages, tools=None, model="mock-1"):
        raise NotImplementedError


class MockProvider(Provider):
    """Deterministic fake LLM. No network, no randomness.

    Behaviours, chosen by inspecting the conversation:
    1. If the last message is a tool result, answer from it.
    2. If tools are offered and the user asks about a ticket or
       a currency conversion, request the matching tool.
    3. If the user asks for invoice JSON and no repair has been
       tried yet, return prose wrapped around JSON (the classic
       failure). After a repair prompt, return clean JSON only.
    4. Otherwise return a short plain answer.
    """

    def complete(self, messages, tools=None, model="mock-1"):
        prompt_text = "\n".join(m.content for m in messages)
        last = messages[-1] if messages else Message("user", "")

        # 1. Tool result came back: produce the final answer.
        if last.role == "tool":
            data = json.loads(last.content)
            if last.name == "convert_currency":
                text = (
                    f"{data['amount_from']} {data['from_currency']} is "
                    f"{data['amount_to']} {data['to_currency']} "
                    f"at a rate of {data['rate']}."
                )
                return self._wrap(prompt_text, text, model)
            if last.name == "lookup_ticket":
                if data.get("found"):
                    text = (
                        f"Ticket {data['id']} ({data['title']}) is "
                        f"{data['status']}, priority {data['priority']}, "
                        f"owned by {data['owner']}."
                    )
                else:
                    text = f"I could not find ticket {data['id']}."
                return self._wrap(prompt_text, text, model)

        # 2. Tool requests.
        if tools:
            low = last.content.lower()
            m = re.search(r"ticket\s+([a-z]+-\d+)", low)
            if "ticket" in low and m:
                call = {"id": "call_1", "name": "lookup_ticket",
                        "arguments": {"ticket_id": m.group(1).upper()}}
                return self._wrap(prompt_text, "", model, tool_call=call)
            m = re.search(
                r"convert\s+([\d.]+)\s+([a-z]{3})\s+to\s+([a-z]{3})", low)
            if m:
                call = {"id": "call_1", "name": "convert_currency",
                        "arguments": {"amount": float(m.group(1)),
                                      "from_currency": m.group(2).upper(),
                                      "to_currency": m.group(3).upper()}}
                return self._wrap(prompt_text, "", model, tool_call=call)

        # 3. Structured invoice extraction.
        if "invoice" in prompt_text.lower():
            if "repair" in prompt_text.lower() or "previous reply" in prompt_text.lower():
                clean = json.dumps({
                    "vendor": "Acme Office Supplies",
                    "total": 1240.50,
                    "currency": "EUR",
                    "due_date": "2026-01-15",
                })
                return self._wrap(prompt_text, clean, model)
            messy = (
                "Sure, here is the invoice data you asked for:\n"
                '{"vendor": "Acme Office Supplies", "total": 1240.50, '
                '"currency": "EUR", "due_date": "2026-01-15"}\n'
                "Let me know if you need anything else."
            )
            return self._wrap(prompt_text, messy, model)

        # 4. Plain fallback.
        return self._wrap(prompt_text, "Mock answer: request received.", model)

    def _wrap(self, prompt_text, text, model, tool_call=None):
        out_text = text if text else json.dumps(tool_call or {})
        return Completion(
            text=text,
            tool_call=tool_call,
            prompt_tokens=count_tokens(prompt_text),
            completion_tokens=count_tokens(out_text),
            model=model,
            finish_reason="tool_calls" if tool_call else "stop",
        )


# --- Tools -----------------------------------------------------------

RATES = {  # fixed example rates, base EUR
    "EUR": 1.0, "USD": 1.08, "GBP": 0.86, "CHF": 0.94,
}

TICKETS = {
    "SUP-1042": {"id": "SUP-1042", "title": "Login fails on mobile",
                 "status": "open", "priority": "high", "owner": "Priya"},
    "SUP-1043": {"id": "SUP-1043", "title": "Invoice PDF is blank",
                 "status": "in progress", "priority": "normal",
                 "owner": "Marco"},
}


def convert_currency(amount, from_currency, to_currency):
    if from_currency not in RATES or to_currency not in RATES:
        return {"error": "unknown currency"}
    rate = RATES[to_currency] / RATES[from_currency]
    return {"amount_from": amount, "from_currency": from_currency,
            "amount_to": round(amount * rate, 2),
            "to_currency": to_currency, "rate": round(rate, 4)}


def lookup_ticket(ticket_id):
    row = TICKETS.get(ticket_id)
    if row is None:
        return {"found": False, "id": ticket_id}
    result = dict(row)
    result["found"] = True
    return result


TOOL_SCHEMAS = [
    {"name": "convert_currency",
     "description": "Convert an amount between currencies.",
     "parameters": {"amount": "number", "from_currency": "string",
                    "to_currency": "string"}},
    {"name": "lookup_ticket",
     "description": "Look up a support ticket by id.",
     "parameters": {"ticket_id": "string"}},
]

TOOL_FUNCS = {"convert_currency": convert_currency,
              "lookup_ticket": lookup_ticket}


# --- Schema validation ----------------------------------------------

def validate_invoice(obj):
    """Hand-written schema check. Returns a list of error strings."""
    errors = []
    if not isinstance(obj, dict):
        return ["top level value is not a JSON object"]
    if not isinstance(obj.get("vendor"), str) or not obj.get("vendor"):
        errors.append("vendor must be a non-empty string")
    total = obj.get("total")
    if not isinstance(total, (int, float)) or isinstance(total, bool):
        errors.append("total must be a number")
    cur = obj.get("currency")
    if not isinstance(cur, str) or len(cur) != 3:
        errors.append("currency must be a 3 letter code")
    due = obj.get("due_date")
    if not isinstance(due, str) or not re.match(r"^\d{4}-\d{2}-\d{2}$", due or ""):
        errors.append("due_date must look like YYYY-MM-DD")
    return errors


def extract_json(text):
    """Parse JSON only if the whole reply is JSON. No guessing."""
    return json.loads(text.strip())


# --- Client ----------------------------------------------------------

@dataclass
class Usage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    calls: int = 0

    def add(self, c):
        self.prompt_tokens += c.prompt_tokens
        self.completion_tokens += c.completion_tokens
        self.calls += 1

    def cost_usd(self, model="mock-1"):
        p = EXAMPLE_PRICES[model]
        return (self.prompt_tokens / 1000.0 * p["input"]
                + self.completion_tokens / 1000.0 * p["output"])


class LLMClient:
    def __init__(self, provider, model="mock-1", timeout_s=30,
                 max_tool_rounds=5):
        self.provider = provider
        self.model = model
        self.timeout_s = timeout_s
        self.max_tool_rounds = max_tool_rounds
        self.usage = Usage()
        self.tools = dict(TOOL_FUNCS)
        self.tool_schemas = list(TOOL_SCHEMAS)

    def _complete_once(self, messages, tools=None):
        start = time.monotonic()
        result = self.provider.complete(messages, tools=tools,
                                        model=self.model)
        elapsed = time.monotonic() - start
        if elapsed > self.timeout_s:
            raise TimeoutError(f"provider took {elapsed:.1f}s")
        self.usage.add(result)
        return result

    def complete_with_retry(self, messages, tools=None, attempts=3):
        """Retry transient failures with simple backoff."""
        last_error = None
        for attempt in range(attempts):
            try:
                return self._complete_once(messages, tools=tools)
            except Exception as exc:  # transient provider errors
                last_error = exc
                if attempt < attempts - 1:
                    time.sleep(0.1 * (2 ** attempt))
        raise RuntimeError(f"provider failed after {attempts} tries: {last_error}")

    def get_structured(self, user_prompt, validator, max_repairs=2):
        """Ask for JSON, validate it, repair by prompting again."""
        messages = [
            Message("system",
                    "Reply with JSON only. No prose, no code fences."),
            Message("user", user_prompt),
        ]
        errors = []
        for repair in range(max_repairs + 1):
            result = self.complete_with_retry(messages)
            try:
                obj = extract_json(result.text)
            except (json.JSONDecodeError, ValueError) as exc:
                errors = [f"reply is not valid JSON only: {exc}"]
                obj = None
            if obj is not None:
                errors = validator(obj)
                if not errors:
                    return obj
            print(f"  validation failed (attempt {repair + 1}): {errors}")
            messages.append(Message("assistant", result.text))
            messages.append(Message(
                "user",
                "Repair: your previous reply failed validation: "
                + "; ".join(errors)
                + ". Reply with valid JSON only, nothing else."))
        raise ValueError(f"could not get valid structured output: {errors}")

    def run_with_tools(self, user_prompt):
        """Tool-calling loop: model asks, code runs, result goes back."""
        messages = [
            Message("system", "Use tools when they help. Be brief."),
            Message("user", user_prompt),
        ]
        for _ in range(self.max_tool_rounds):
            result = self.complete_with_retry(
                messages, tools=self.tool_schemas)
            if result.tool_call is None:
                return result.text
            call = result.tool_call
            print(f"  tool call: {call['name']}({call['arguments']})")
            func = self.tools.get(call["name"])
            if func is None:
                tool_result = {"error": f"unknown tool {call['name']}"}
            else:
                tool_result = func(**call["arguments"])
            print(f"  tool result: {tool_result}")
            messages.append(Message("assistant", "", tool_call=call,
                                    tool_call_id=call["id"]))
            messages.append(Message("tool", json.dumps(tool_result),
                                    tool_call_id=call["id"],
                                    name=call["name"]))
        raise RuntimeError("tool loop did not finish in time")


def main():
    client = LLMClient(MockProvider())

    print("=== Demo 1: structured output with repair ===")
    invoice = client.get_structured(
        "Extract the invoice: Acme Office Supplies, total 1240.50 EUR, "
        "due 2026-01-15. Return vendor, total, currency, due_date.",
        validate_invoice)
    print(f"  parsed invoice: {invoice}")

    print()
    print("=== Demo 2: tool calling, currency ===")
    answer = client.run_with_tools("Please convert 250 EUR to USD.")
    print(f"  final answer: {answer}")

    print()
    print("=== Demo 3: tool calling, ticket lookup ===")
    answer = client.run_with_tools("What is the status of ticket SUP-1042?")
    print(f"  final answer: {answer}")

    print()
    print("=== Usage and cost (example prices) ===")
    u = client.usage
    print(f"  calls: {u.calls}")
    print(f"  prompt tokens: {u.prompt_tokens}")
    print(f"  completion tokens: {u.completion_tokens}")
    print(f"  total tokens: {u.prompt_tokens + u.completion_tokens}")
    print(f"  estimated cost: ${u.cost_usd():.6f} USD")
    print("  prices used (example only): mock-1 input $0.003 / 1k tokens, "
          "output $0.015 / 1k tokens")


if __name__ == "__main__":
    main()
