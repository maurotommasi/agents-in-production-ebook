# Project 1: Enterprise Knowledge Copilot

A retrieval system over internal company documents with per-user
permissions enforced inside the search, citations on every answer, and an
append-only audit log. Pure Python 3.10 or newer, standard library only.

## Files

- `copilot.py` ,  the full system: chunking, embeddings, permission-filtered
  search, answering with citations, refusal rule, audit log, demo corpus.
- `eval_copilot.py` ,  the evaluation suite: retrieval recall on allowed
  questions, leak rate on denied questions, refusal accuracy.

## Setup

No dependencies to install. You need Python 3.10 or newer.

```bash
cd code/project1
python3 --version
```

Optional, to use a real embeddings API instead of the offline embedder:

```bash
export COPILOT_EMBEDDINGS=api
export EMBEDDINGS_API_KEY=your-key
export EMBEDDINGS_BASE_URL=https://api.openai.com/v1   # default
export EMBEDDINGS_MODEL=text-embedding-3-large         # default
```

## Run

Demo run (five scripted questions, including one the user has no
permission to answer):

```bash
python3 copilot.py
```

One question as a chosen user (`sara`, `tom`, `priya` or `alex`):

```bash
python3 copilot.py --user sara --ask "How do I roll back a deployment?"
python3 copilot.py --user sara --ask "What is the salary band for a senior engineer?"
```

Evaluation suite:

```bash
python3 eval_copilot.py
```

Every question the copilot answers (or refuses) is appended to
`audit.jsonl` in the working directory. Set `COPILOT_AUDIT` to change the
path.

## Expected output

Demo run, shortened:

```
Q (Sara Lindqvist, platform engineer): How do I roll back a production deployment?
A: To roll back a production deployment, open the pipeline run for the release, choose the previous image tag, and select Redeploy. [C0]
   citations: ['eng-deploy#c0']  refused: False

Q (Sara Lindqvist, platform engineer): What is the salary band for a senior engineer?
A: I do not have access to information that answers that question. If you believe a document should cover it, contact the team that owns the document store.
   citations: []  refused: True
```

Evaluation suite:

```
Cases:            15  (allowed 10, denied 5)
Retrieval recall: 1.00  (10/10 allowed questions found their document)
Leaks:            0  (bar: 0)
Refusal accuracy: 1.00

EVAL RESULT: PASS
```

## What to swap in production

- `HashEmbedder` for a real embedding model (the `ApiEmbedder` class is the
  seam). Retrieval quality, especially for synonyms and paraphrases, comes
  from this swap.
- `VectorIndex` for a vector database. Keep the contract: the group filter
  is a parameter of the search call, applied before ranking.
- `ExtractiveAnswerer` for an LLM answerer that receives `ANSWER_PROMPT`
  and the same permitted chunks, and returns citations in the same format.
- The demo corpus for connectors to your document stores, with ACL sync on
  a schedule, because permissions change after documents are indexed.
