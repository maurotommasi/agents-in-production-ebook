# Agents in Production — Companion Code

Companion code for **_Agents in Production: The Enterprise Engineering Handbook_** by Mauro Tommasi.

Every program in the book lives here. Each folder is self-contained, runnable code that matches its chapter or project in the book: no fragments, no pseudocode. Every program was run and verified during the writing of the book.

## Layout

One top-level folder per chapter and per project:

| Folder | Contents |
| --- | --- |
| `ch01` – `ch30` | Code for Chapters 1 to 30 (Chapter 29, "AI in the Real World", is in `ch29-realworld`) |
| `project1` – `project6` | The six build projects, ending with the final capstone |

Each folder carries its own `README.md` with setup and run instructions for that chapter or project.

## Chapters

- `ch01` — Chapter 1: The Math You Actually Need
- `ch02` — Chapter 2: logistic regression from scratch
- `ch03` — Chapter 3: attention demo
- `ch04` — Chapter 4: LLM client
- `ch05` — Chapter 5: a complete RAG service
- `ch06` — Chapter 6: the agent loop
- `ch07` — Chapter 7: an agent that gets its tools over MCP
- `ch08` — Chapter 8: the agent harness
- `ch09` — Chapter 9: multi-agent systems
- `ch10` — Chapter 10: evals, guardrails and the regression gate
- `ch11` — Chapter 11: agent memory
- `ch12` — Chapter 12: browser agent (computer use)
- `ch13` — Chapter 13: code review bot for SWE teams
- `ch14` — Chapter 14: voice pipeline (real-time agents)
- `ch15` — Chapter 15: a model gateway you can run
- `ch16` — Chapter 16: DevOps for AI
- `ch17` — Chapter 17: incremental ingestion pipeline (data engineering)
- `ch18` — Chapter 18: the fine-tuning pipeline, without a GPU
- `ch19` — Chapter 19: PII redaction and a tamper-evident audit log (security)
- `ch20` — Chapter 20: a red team test harness for your own agent
- `ch21` — Chapter 21: audit evidence and approval gate (regulated industries)
- `ch22` — Chapter 22: a router with caching, fallback and a budget (reliability and cost)
- `ch23` — Chapter 23: a production rollout tester
- `ch24` — Chapter 24: a two-tier agent, small model first (edge)
- `ch25` — Chapter 25: streaming, confidence, corrections and the handoff package (agent UX)
- `ch26` — Chapter 26: vendor scoring (procurement)
- `ch27` — Chapter 27: org check (team and org design)
- `ch28` — Chapter 28: the capstone in miniature
- `ch29-realworld` — Chapter 29: transaction monitor (AI in the real world)
- `ch30` — Chapter 30: swap test (the agent roadmap)

## Projects

- `project1` — Project 1: Enterprise Knowledge Copilot
- `project2` — Project 2: Customer Support Agent With Tools
- `project3` — Project 3: Incident Response Agent
- `project4` — Project 4: Back-Office Document Agent
- `project5` — Project 5: Voice Support Agent
- `project6` — Project 6 (Final Capstone): Prior Authorization Platform for a Health Plan, on AWS, with Terraform, Kubernetes manifests, GitHub Actions eval gates, GitOps and the full enterprise programme layer

## Running the code

Open the folder for the chapter or project you want and follow its `README.md`. Folders with a `package.json` install their dependencies with `npm install`; Python folders list their requirements in their README or a requirements file.

Author: Mauro Tommasi — [LinkedIn](https://www.linkedin.com/in/maurotommasi/)
