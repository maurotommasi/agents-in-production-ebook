#!/usr/bin/env python3
"""A complete retrieval augmented generation (RAG) service.

Chapter 5 of Agents in Production. Pure Python 3 standard library.
No pip installs, no network calls, no API keys.

Offline:  documents -> chunks -> embeddings -> in-memory index
Online:   question -> embedding -> hybrid retrieval -> rerank
          -> extractive grounded answer with citations, or a refusal

Teaching stand-in, stated plainly: the embedder below is a
deterministic hashing bag-of-words embedder, NOT a trained embedding
model. It puts texts that share words close together. It cannot
understand that "holiday" and "leave" mean similar things. A
production system swaps this one class for a real embedding model
API and keeps the rest of the file. See README.md for the swap.

    python3 rag_service.py              # run the evaluation set
    python3 rag_service.py --eval       # same, explicit
    python3 rag_service.py --serve 8000 # HTTP API on port 8000
"""

import hashlib
import json
import math
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Ten short company policy documents, kept as data in this file so the
# service runs offline. In a real system these texts come from a document
# store or wiki export. Keep them factual: answers quote them verbatim.
DOCUMENTS = [
    {"id": "doc-refunds", "title": "Customer Refund Policy",
     "text": "Customers may request a refund within 30 days of purchase. Refunds are paid to the original payment method within 10 business days. Digital products that have been downloaded cannot be refunded. A refund above 500 dollars needs approval from a team lead. Subscription fees are refunded only for full unused months."},
    {"id": "doc-annual-leave", "title": "Annual Leave Policy",
     "text": "Full time staff receive 25 days of annual leave each year. Leave requests must be submitted at least 2 weeks in advance. A manager approves or rejects a leave request within 5 working days. Up to 5 unused leave days may be carried into the next year. Leave during the December peak period needs director approval."},
    {"id": "doc-sick-leave", "title": "Sick Leave Policy",
     "text": "Staff who are ill should notify their manager before 9 in the morning. Sick leave of 3 days or fewer needs no medical certificate. Sick leave longer than 3 days needs a medical certificate from a doctor. Sick pay is paid at the full normal salary for the first 4 weeks. A return to work meeting is held after any absence longer than 2 weeks."},
    {"id": "doc-expenses", "title": "Expenses Policy",
     "text": "Business expenses are claimed through the finance portal within 30 days. Every expense claim needs an itemised receipt. Meals on business travel are reimbursed up to 60 dollars per day. Alcohol is never reimbursed. Expenses above 250 dollars need approval before the money is spent."},
    {"id": "doc-security", "title": "Security and Password Policy",
     "text": "Passwords must be at least 14 characters long. Multi factor authentication is required on every company account. Passwords must never be shared, even with a manager or IT support. A suspected security incident must be reported to the security team within 1 hour. Company laptops must use full disk encryption at all times."},
    {"id": "doc-remote-work", "title": "Remote Work Policy",
     "text": "Staff may work remotely up to 3 days per week. Remote work from another country needs written approval in advance. Core collaboration hours are 10 in the morning to 3 in the afternoon. Remote workers must use the company VPN on public networks. Each team holds one in person anchor day per week in the office."},
    {"id": "doc-travel", "title": "Business Travel Policy",
     "text": "Business travel must be booked at least 14 days before departure. Economy class is the standard for flights under 6 hours. Hotels are booked up to a limit of 180 dollars per night. Travel insurance is provided for every business trip. A travel request needs budget holder approval before booking."},
    {"id": "doc-equipment", "title": "Equipment Policy",
     "text": "Every employee receives a laptop and one external monitor. Equipment is refreshed every 4 years. A broken laptop is reported to IT support and replaced within 2 working days. Personal software must not be installed on company equipment. All equipment must be returned on the last working day when leaving."},
    {"id": "doc-data-protection", "title": "Data Protection Policy",
     "text": "Personal data may only be used for the purpose it was collected for. Customer data must not be copied to personal devices or personal email. A data breach must be reported to the data protection officer within 24 hours. Personal data is deleted when its retention period ends. Access to customer records is logged and reviewed every quarter."},
    {"id": "doc-working-hours", "title": "Working Hours and Overtime Policy",
     "text": "The standard working week is 40 hours. Overtime must be agreed with a manager before it is worked. Overtime is paid at 1.5 times the normal hourly rate. Staff must take a break of at least 30 minutes after 6 hours of work. No one may work more than 48 hours in a single week."},
]
EMBEDDING_DIM = 128        # fixed vector size for the hashing embedder
CHUNK_WORDS = 28           # words per chunk
CHUNK_OVERLAP = 8          # words shared by neighbouring chunks
TOP_K = 3                  # chunks retrieved per question
VECTOR_WEIGHT = 0.7        # hybrid score: weight of the vector score
KEYWORD_WEIGHT = 0.3       # hybrid score: weight of the keyword score
REFUSAL_THRESHOLD = 0.20   # best reranked score below this: refuse
KEYWORD_FLOOR = 0.35       # best chunk must also cover this share of
                           # the weighted question terms (see 5.6)
STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "do", "does",
    "did", "can", "could", "may", "must", "should", "what", "when", "how",
    "many", "much", "long", "who", "whom", "i", "you", "he", "she", "it",
    "we", "they", "my", "your", "his", "her", "our", "their", "me", "him",
    "us", "them", "of", "to", "in", "on", "at", "for", "with", "from", "by",
    "and", "or", "if", "than", "then", "so", "as", "per", "any",
}
TOKEN_RE = re.compile(r"[a-z0-9]+")
def stem(token):
    """Very light stemming: drop a trailing plural s, so "meal" in
    a question matches "meals" in a document. Not a real stemmer,
    but consistent: the same rule runs on documents and questions,
    so both sides land on the same form."""
    if len(token) > 3 and token.endswith("s") and not token.endswith("ss"):
        return token[:-1]
    return token
def tokenize(text):
    """Lowercase word tokens, stemmed, with stopwords removed."""
    return [stem(t) for t in TOKEN_RE.findall(text.lower())
            if t not in STOPWORDS]
class Chunk:
    def __init__(self, chunk_id, doc_id, title, text):
        self.chunk_id = chunk_id
        self.doc_id = doc_id
        self.title = title
        self.text = text
        self.vector = None
def chunk_document(doc, chunk_words=CHUNK_WORDS, overlap=CHUNK_OVERLAP):
    """Split one document into overlapping word windows. Overlap
    exists because a sentence that matters often sits on a boundary:
    without it, a fact split across two chunks is weakly present in
    both and strongly present in neither."""
    words = doc["text"].split()
    step = max(1, chunk_words - overlap)
    chunks = []
    for n, start in enumerate(range(0, len(words), step)):
        piece = words[start:start + chunk_words]
        chunk_id = "%s#%d" % (doc["id"], n)
        chunks.append(Chunk(chunk_id, doc["id"], doc["title"], " ".join(piece)))
        if start + chunk_words >= len(words):
            break
    return chunks
class HashingEmbedder:
    """Deterministic hashing bag-of-words embedder (teaching
    stand-in). Each token is hashed to a fixed slot in a vector of
    EMBEDDING_DIM numbers, weighted, and counted. The vector is
    normalised to length 1, so cosine similarity is a plain dot
    product. Same input, same vector, on any machine, no model file,
    no network. The cost: only shared words create similarity.
    Synonyms are invisible."""

    def embed(self, text, weights=None):
        vector = [0.0] * EMBEDDING_DIM
        for token in tokenize(text):
            digest = hashlib.md5(token.encode("utf-8")).digest()
            slot = int.from_bytes(digest[:4], "little") % EMBEDDING_DIM
            weight = 1.0 if weights is None else weights.get(token, 1.0)
            vector[slot] += weight
        norm = math.sqrt(sum(v * v for v in vector))
        return [v / norm for v in vector] if norm else vector
def cosine(a, b):
    """Cosine similarity of two normalised vectors: the dot product."""
    return sum(x * y for x, y in zip(a, b))
class VectorIndex:
    """In-memory index: a list of chunks, each with its vector.
    Search is a linear scan: the right choice at this size, and an
    honest one to teach, because the scan is exact. At millions of
    chunks a production system uses an approximate nearest neighbour
    index, trading a little recall for a lot of speed. The interface,
    search(query_vector, k), stays the same."""

    def __init__(self, embedder):
        self.embedder = embedder
        self.chunks = []
        self.idf = {}

    def build(self, documents):
        self.chunks = []
        for doc in documents:
            for chunk in chunk_document(doc):
                self.chunks.append(chunk)
        # Inverse document frequency. A word in nearly every chunk
        # ("company", "policy") says almost nothing about which chunk
        # answers a question, so it gets a low weight. A rare word
        # ("refund", "overtime") gets a high one. Without this,
        # generic words push unrelated chunks over the refusal
        # threshold and the service answers questions the corpus
        # cannot support.
        total = len(self.chunks)
        doc_freq = {}
        for chunk in self.chunks:
            for term in set(tokenize(chunk.title + " " + chunk.text)):
                doc_freq[term] = doc_freq.get(term, 0) + 1
        self.idf = {term: math.log((total + 1) / (freq + 1)) + 1.0
                    for term, freq in doc_freq.items()}
        # A query word the corpus never uses is strong evidence the
        # corpus has no answer, so unseen words carry the top weight
        # in the keyword score denominator below.
        self.unseen_weight = math.log(total + 1) + 1.0
        for chunk in self.chunks:
            chunk.vector = self.embedder.embed(
                chunk.title + " " + chunk.text, self.idf)
        return len(self.chunks)

    def search(self, query_vector, k=TOP_K):
        scored = [(cosine(query_vector, c.vector), c) for c in self.chunks]
        scored.sort(key=lambda pair: pair[0], reverse=True)
        return scored[:k]
def keyword_score(question_tokens, chunk, idf=None, unseen_weight=1.0):
    """IDF weighted share of question terms that appear in the chunk.

    Plain term counting treats "company" and "refund" as equals.
    Weighting by inverse document frequency does not: matching a
    rare, specific term counts for much more than matching a word
    that appears in every policy.
    """
    terms = set(question_tokens)
    if not terms:
        return 0.0
    weights = idf or {}
    chunk_terms = set(tokenize(chunk.title + " " + chunk.text))
    total_weight = sum(weights.get(t, unseen_weight) for t in terms)
    hit_weight = sum(weights.get(t, unseen_weight)
                     for t in terms if t in chunk_terms)
    return hit_weight / total_weight if total_weight else 0.0
def hybrid_retrieve(index, embedder, question, k=TOP_K):
    """Combine vector similarity with keyword overlap. Vector search
    alone misses exact terms that matter: policy numbers, names,
    error codes. Keyword search alone misses wording differences.
    The hybrid score is a weighted sum: simple, debuggable, and the
    production default in many real systems."""
    query_vector = embedder.embed(question, index.idf)
    candidates = index.search(query_vector, k=max(k * 3, k))
    q_tokens = tokenize(question)
    results = []
    for vector_score, chunk in candidates:
        kw = keyword_score(q_tokens, chunk, index.idf, index.unseen_weight)
        hybrid = VECTOR_WEIGHT * vector_score + KEYWORD_WEIGHT * kw
        results.append({"chunk": chunk,
                        "vector_score": round(vector_score, 4),
                        "keyword_score": round(kw, 4),
                        "score": round(hybrid, 4)})
    results.sort(key=lambda r: r["score"], reverse=True)
    return results[:k]
def rerank(results, question):
    """Second pass over the short list, with two cheap signals.
    One: a chunk whose document title contains a question term is
    usually about the question, not just mentioning it. Two: term
    density, so a short chunk packed with question terms beats a
    long chunk that mentions one term once. Both boosts are capped,
    so reranking reorders close results, never overrules them."""
    q_terms = set(tokenize(question))
    for r in results:
        chunk = r["chunk"]
        title_terms = set(tokenize(chunk.title))
        title_boost = 0.05 if q_terms & title_terms else 0.0
        chunk_terms = tokenize(chunk.text)
        density = (sum(1 for t in chunk_terms if t in q_terms)
                   / len(chunk_terms)) if chunk_terms else 0.0
        r["score"] = round(r["score"] + title_boost + min(density, 0.10), 4)
    results.sort(key=lambda r: r["score"], reverse=True)
    return results
def split_sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
def build_answer(question, results):
    """Build an extractive, grounded answer, or refuse. Extractive
    means the answer sentences are copied from the retrieved chunks,
    never rewritten. That removes a whole class of hallucination:
    the service cannot state a number that is not in a chunk. The
    cost is style: answers read like policy text, because they are
    policy text. A production system often hands these same chunks
    and citations to a language model to write a fluent answer,
    instructed to use only the chunks and cite them. The refusal
    rule stays the same either way: weak retrieval, no guess."""
    # Two refusal tests, both must pass before anything is answered.
    # The combined score alone is not enough: a question full of
    # generic words ("company policy on office parking") can score
    # well against an unrelated chunk. So the best chunk must also
    # cover a minimum share of the weighted question terms. With a
    # word based embedder, an answer needs that lexical support. A
    # production system calibrates its own thresholds on labelled
    # data instead of copying these numbers. See the eval mode.
    weak_score = not results or results[0]["score"] < REFUSAL_THRESHOLD
    weak_support = not results or results[0]["keyword_score"] < KEYWORD_FLOOR
    if weak_score or weak_support:
        return {"answer": "I cannot answer that from the documents "
                           "I have. The information is not in the "
                           "documents.",
                "citations": [], "answered": False,
                "best_score": results[0]["score"] if results else 0.0}
    q_terms = set(tokenize(question))
    best = results[0]["chunk"]
    sentences = split_sentences(best.text)
    # Rank sentences by distinct question terms carried, keep the
    # best two, restore document order. The first sentence of a
    # chunk is often scene setting, not the answer.
    ranked = sorted(range(len(sentences)), reverse=True,
                    key=lambda i: len(q_terms & set(tokenize(sentences[i]))))
    chosen = sorted(ranked[:2]) if sentences else []
    picked = [sentences[i] for i in chosen
              if q_terms & set(tokenize(sentences[i]))]
    if not picked:
        picked = sentences[:1]
    answer = " ".join(picked)
    return {"answer": answer, "citations": [best.chunk_id],
            "answered": True, "best_score": results[0]["score"]}
def ask(index, embedder, question):
    results = rerank(hybrid_retrieve(index, embedder, question), question)
    outcome = build_answer(question, results)
    outcome["question"] = question
    outcome["retrieved"] = [{
        "chunk_id": r["chunk"].chunk_id, "doc_id": r["chunk"].doc_id,
        "score": r["score"], "vector_score": r["vector_score"],
        "keyword_score": r["keyword_score"],
    } for r in results]
    return outcome
EVAL_CASES = [  # (question, expected doc id, or None: no answer exists)
    ("How many days do I have to request a refund?", "doc-refunds"),
    ("How many days of annual leave do full time staff get?", "doc-annual-leave"),
    ("When do I need a medical certificate for sick leave?", "doc-sick-leave"),
    ("What is the daily meal limit for expenses on business travel?", "doc-expenses"),
    ("How long must a password be?", "doc-security"),
    ("How many days per week can staff work remotely?", "doc-remote-work"),
    ("What is the hotel limit per night on a business trip?", "doc-travel"),
    ("How often is equipment refreshed?", "doc-equipment"),
    ("Within how many hours must a data breach be reported?", "doc-data-protection"),
    ("What rate is overtime paid at?", "doc-working-hours"),
    ("What is the company policy on office parking permits?", None),
    ("How do I book the company gym?", None),
]
def run_eval(index, embedder):
    print("Evaluation: %d labelled questions, recall at %d" % (len(EVAL_CASES), TOP_K))
    print("-" * 64)
    hits = answerable = answered = correct_refusals = 0
    for question, expected_doc in EVAL_CASES:
        outcome = ask(index, embedder, question)
        answered += 1 if outcome["answered"] else 0
        if expected_doc is None:
            correct_refusals += 0 if outcome["answered"] else 1
            note = ("answered (should refuse)" if outcome["answered"]
                    else "refused (correct)")
            print("Q: %s\n   expected: no answer | %s" % (question, note))
        else:
            answerable += 1
            hit = expected_doc in [r["doc_id"] for r in outcome["retrieved"]]
            hits += 1 if hit else 0
            print("Q: %s\n   expected: %s | in top %d: %s | answered: %s"
                  % (question, expected_doc, TOP_K, hit, outcome["answered"]))
    refused = len(EVAL_CASES) - answered
    print("-" * 64)
    recall = hits / answerable if answerable else 0.0
    print("Recall at %d: %d/%d = %.2f" % (TOP_K, hits, answerable, recall))
    print("Answered: %d | Refused: %d | Correct refusals: %d of %d unanswerable"
          % (answered, refused, correct_refusals,
             sum(1 for _, d in EVAL_CASES if d is None)))
    return recall
INDEX = None
EMBEDDER = HashingEmbedder()
def rebuild_index():
    global INDEX
    INDEX = VectorIndex(EMBEDDER)
    count = INDEX.build(DOCUMENTS)
    return count
class Handler(BaseHTTPRequestHandler):
    def _send_json(self, status, payload):
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(status)
        for name, value in (("Content-Type", "application/json"),
                            ("Content-Length", str(len(body)))):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)
    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw.decode("utf-8"))
    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "chunks": len(INDEX.chunks)})
        else:
            self._send_json(404, {"error": "not found"})
    def do_POST(self):
        if self.path == "/ingest":
            count = rebuild_index()
            self._send_json(200, {"documents": len(DOCUMENTS), "chunks": count})
        elif self.path == "/ask":
            try:
                data = self._read_json()
            except (ValueError, UnicodeDecodeError):
                self._send_json(400, {"error": "request body must be JSON"})
                return
            question = str(data.get("question", "")).strip()
            if not question:
                self._send_json(400, {"error": "field 'question' is required"})
                return
            self._send_json(200, ask(INDEX, EMBEDDER, question))
        else:
            self._send_json(404, {"error": "not found"})
def serve(port):
    rebuild_index()
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("RAG service listening on http://127.0.0.1:%d" % port)
    print("POST /ingest to reindex, POST /ask with JSON {\"question\": \"...\"}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
def main(argv):
    count = rebuild_index()
    print("Indexed %d documents into %d chunks (dim %d)."
          % (len(DOCUMENTS), count, EMBEDDING_DIM))
    if "--serve" in argv:
        pos = argv.index("--serve")
        serve(int(argv[pos + 1]) if pos + 1 < len(argv) else 8000)
        return 0
    run_eval(INDEX, EMBEDDER)
    return 0
if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
