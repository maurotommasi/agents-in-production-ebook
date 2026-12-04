# Chapter 5 code: a complete RAG service

Companion code for Chapter 5, "RAG End to End", of *Agents in Production*
by Mauro Tommasi.

A retrieval augmented generation (RAG) service in pure Python 3 standard
library. No pip installs, no network calls, no API keys. It runs fully
offline.

One file: `rag_service.py`. It contains the whole service (chunker,
embedder, vector index, hybrid search, rerank, grounded answer builder
with citations and refusal, evaluation mode, and an HTTP API built on
`http.server`) plus the built-in corpus as data at the top of the file:
10 short company policy documents (refunds, annual leave, sick leave,
expenses, security, remote work, travel, equipment, data protection,
working hours).

## Setup

You need Python 3.8 or newer. Nothing else.

```bash
cd code/ch05
python3 --version
```

## Run the evaluation

```bash
python3 rag_service.py --eval
```

Real output, captured from an actual run:

```text
Indexed 10 documents into 29 chunks (dim 128).
Evaluation: 12 labelled questions, recall at 3
----------------------------------------------------------------
Q: How many days do I have to request a refund?
   expected: doc-refunds | in top 3: True | answered: True
Q: How many days of annual leave do full time staff get?
   expected: doc-annual-leave | in top 3: True | answered: True
Q: When do I need a medical certificate for sick leave?
   expected: doc-sick-leave | in top 3: True | answered: True
Q: What is the daily meal limit for expenses on business travel?
   expected: doc-expenses | in top 3: True | answered: True
Q: How long must a password be?
   expected: doc-security | in top 3: True | answered: True
Q: How many days per week can staff work remotely?
   expected: doc-remote-work | in top 3: True | answered: True
Q: What is the hotel limit per night on a business trip?
   expected: doc-travel | in top 3: True | answered: True
Q: How often is equipment refreshed?
   expected: doc-equipment | in top 3: True | answered: True
Q: Within how many hours must a data breach be reported?
   expected: doc-data-protection | in top 3: True | answered: True
Q: What rate is overtime paid at?
   expected: doc-working-hours | in top 3: True | answered: True
Q: What is the company policy on office parking permits?
   expected: no answer | refused (correct)
Q: How do I book the company gym?
   expected: no answer | refused (correct)
----------------------------------------------------------------
Recall at 3: 10/10 = 1.00
Answered: 10 | Refused: 2 | Correct refusals: 2 of 2 unanswerable
```

Read the numbers honestly. Recall at 3 of 1.00 on 10 answerable questions
written by the same person who wrote the documents is a smoke test, not
a quality claim. A real eval set has hundreds of questions written by
people who did not write the corpus, including paraphrases that share
almost no words with the documents. This embedder would score far worse
on those, for the reason given below.

## Run the server

```bash
python3 rag_service.py --serve 8000
```

Rebuild the index (documents, chunks):

```bash
curl -s -X POST http://127.0.0.1:8000/ingest
```

```json
{
  "documents": 10,
  "chunks": 29
}
```

Ask a question:

```bash
curl -s -X POST http://127.0.0.1:8000/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"How many days do I have to request a refund?"}'
```

Real response, captured from an actual run:

```json
{
  "answer": "Customers may request a refund within 30 days of purchase. Refunds are paid to the original payment method within 10 business days.",
  "citations": [
    "doc-refunds#0"
  ],
  "answered": true,
  "best_score": 0.8455,
  "question": "How many days do I have to request a refund?",
  "retrieved": [
    {
      "chunk_id": "doc-refunds#0",
      "doc_id": "doc-refunds",
      "score": 0.8455,
      "vector_score": 0.565,
      "keyword_score": 1.0
    },
    {
      "chunk_id": "doc-refunds#1",
      "doc_id": "doc-refunds",
      "score": 0.7187,
      "vector_score": 0.4885,
      "keyword_score": 0.7559
    },
    {
      "chunk_id": "doc-refunds#2",
      "doc_id": "doc-refunds",
      "score": 0.4373,
      "vector_score": 0.4324,
      "keyword_score": 0.2821
    }
  ]
}
```

Ask something the corpus does not cover and the service refuses instead
of guessing:

```bash
curl -s -X POST http://127.0.0.1:8000/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"What is the company policy on office parking permits?"}'
```

The answer field reads: "I cannot answer that from the documents I have.
The information is not in the documents.", with `"answered": false` and
an empty citations list. Stop the server with Ctrl+C.

There is also `GET /health`, which returns the status and chunk count.

## The embedder is a teaching stand-in

`HashingEmbedder` hashes each word into a fixed slot of a 128 number
vector, weighted by inverse document frequency. It is deterministic and
needs no model file, which is why the book uses it. It is not a trained
embedding model. It knows that two texts sharing words are similar. It
knows nothing about meaning: "holiday" and "leave" are unrelated to it,
and a question phrased with synonyms will miss the right chunk.

## Swapping in a real embedding API

One class changes. Everything else stays.

1. Write a class with the same method shape:
   `embed(text, weights=None)` returning a list of floats of a fixed
   length. Inside it, call your provider's embeddings endpoint with the
   text and return the vector it gives back. Ignore `weights`; a trained
   model does not need the IDF weighting, which exists here only to
   rescue the hashing embedder from generic words.
2. Set `EMBEDDING_DIM` to the size your model returns, or read the size
   from the first vector you get back.
3. Pass your class to `VectorIndex` in place of `HashingEmbedder` in
   `rebuild_index()`.
4. Re-run the evaluation before you trust anything. Then re-tune
   `REFUSAL_THRESHOLD` and `KEYWORD_FLOOR` on your own labelled set:
   with a semantic embedder, good paraphrases can have low keyword
   scores, so the keyword floor usually comes down or goes away, and
   the score threshold does the work alone. The numbers in this file
   were calibrated for this embedder on this corpus. They are not
   transferable constants.

Two production notes that follow from the swap. First, embeddings cost
money per call and add latency, so cache question embeddings and batch
document embeddings at ingest time. Second, the model name and version
become part of your index: vectors from two different models do not live
in the same space, so changing the model means re-indexing everything,
not mixing old and new vectors.

## Design choices worth arguing with

- **Extractive answers.** The answer sentences are copied from the best
  chunk, never rewritten, so the service cannot state a number that is
  not in a chunk. The cost is style. Chapter text explains where a
  language model writer fits and what it must be forbidden to do.
- **Linear scan search.** Exact and correct at 29 chunks. At millions of
  chunks you would use an approximate nearest neighbour index behind the
  same `search` method.
- **In-memory index.** Restarting the server rebuilds it from the
  DOCUMENTS list in milliseconds. A real corpus needs a persistent index
  and an ingest pipeline; see section 5.8 of the chapter.
