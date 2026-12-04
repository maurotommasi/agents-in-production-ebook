#!/usr/bin/env python3
"""
document_agent.py

Project 4: Back-Office Document Agent.

A complete, runnable reference implementation of the system designed in
Project 4 of "Agents in Production". It takes invoices and claims the way
a finance team receives them, extracts the fields, checks every field it
is unsure about with a human, validates the document against hard rules
(totals, tax IDs, duplicates, purchase order match, bank detail changes),
posts the clean ones straight through to the ERP, routes the rest to an
exception queue with reasons attached, and writes a hash chained audit
record for every action taken by anyone, human or machine.

The extractor in this file is rule based so the program runs offline with
no API key. In production a vision model sits behind the same interface
and returns the same FieldValue objects, including a confidence score per
field. The validation engine, the routing and the audit trail do not care
which extractor produced the fields, and that separation is the point of
the design.

Run:  python3 document_agent.py     (Python 3.11 or newer, stdlib only)
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from decimal import Decimal, ROUND_HALF_UP

# ------------------------------------------------------------ constants

CONFIDENCE_THRESHOLD = Decimal("0.85")
MODEL_VERSION = "rule-extractor-1.0 (stand-in for a vision model)"
MONEY = Decimal("0.01")


def money(value: str) -> Decimal:
    return Decimal(value).quantize(MONEY, rounding=ROUND_HALF_UP)


# ------------------------------------------------------------ data types

@dataclass
class FieldValue:
    """One extracted field. The confidence score travels with the value
    everywhere it goes, because a number without its confidence is how
    extraction errors become payments."""
    value: str
    confidence: Decimal
    page: int = 1


@dataclass
class Document:
    doc_id: str
    source: str                 # where it arrived: email, portal, scan
    text: str                   # the text layer, as OCR or a parser returns it
    confidence_hints: dict      # field name -> confidence, set by fixtures
                                # to simulate a hard scan or a clean PDF


@dataclass
class ExtractedDocument:
    doc_id: str
    kind: str                   # invoice, claim, credit_note, unknown
    fields: dict                # name -> FieldValue


@dataclass
class Issue:
    rule: str
    message: str
    blocking: bool = True


@dataclass
class Posting:
    doc_id: str
    vendor: str
    amount: Decimal
    reference: str


# ------------------------------------------------------------ audit trail
# Append-only, hash chained. Every record carries the hash of the record
# before it, so deleting or editing a record in the middle breaks the
# chain and the verification below fails. Auditors do not have to trust
# the application; they can recompute the chain themselves.

class AuditTrail:
    def __init__(self) -> None:
        self.records: list[dict] = []
        self._prev_hash = "GENESIS"

    def append(self, actor: str, action: str, doc_id: str, detail: str) -> dict:
        record = {
            "seq": len(self.records) + 1,
            "actor": actor,
            "action": action,
            "doc_id": doc_id,
            "detail": detail,
            "model_version": MODEL_VERSION if actor == "agent" else "n/a",
            "prev_hash": self._prev_hash,
        }
        payload = json.dumps(record, sort_keys=True).encode()
        record["hash"] = hashlib.sha256(payload).hexdigest()[:16]
        self._prev_hash = record["hash"]
        self.records.append(record)
        return record

    def verify(self) -> bool:
        prev = "GENESIS"
        for record in self.records:
            if record["prev_hash"] != prev:
                return False
            body = {k: v for k, v in record.items() if k != "hash"}
            digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]
            if digest != record["hash"]:
                return False
            prev = record["hash"]
        return True


# ------------------------------------------------------------ master data
# In production these come from the ERP and the vendor master file. The
# agent reads them; it never writes them. A change to a vendor bank
# account is a master data event, never something an invoice can cause.

VENDOR_MASTER = {
    "Alpen Office Supplies AG": {"tax_id": "DE123456786", "bank_account": "DE44 5001 0517 5407 3249 31"},
    "Bergmann Logistik GmbH": {"tax_id": "DE987654324", "bank_account": "DE89 3704 0044 0532 0130 00"},
}

PURCHASE_ORDERS = {
    "PO-9001": {"vendor": "Alpen Office Supplies AG", "amount": money("1210.00"), "open": True},
    "PO-9002": {"vendor": "Bergmann Logistik GmbH", "amount": money("5400.00"), "open": True},
}

KEY_FIELDS = {
    "invoice": ["vendor", "invoice_number", "total", "tax_id"],
    "claim": ["claimant", "policy_number", "amount"],
}


# ------------------------------------------------------------ extractor
# The extractor interface is the seam between the model and the business
# rules. Anything that returns ExtractedDocument can sit behind it.

class RuleBasedExtractor:
    """Parses the text layer with patterns. Deterministic, free, and
    honest about its limits: it cannot read a photographed receipt, which
    is exactly the job the vision model does in production."""

    PATTERNS = {
        "vendor": r"From:\s*(.+)",
        "invoice_number": r"Invoice number:\s*(\S+)",
        "claim_number": r"Claim number:\s*(\S+)",
        "claimant": r"Claimant:\s*(.+)",
        "policy_number": r"Policy number:\s*(\S+)",
        "po_number": r"PO reference:\s*(\S+)",
        "subtotal": r"Subtotal:\s*EUR\s*([\d,]+\.\d{2})",
        "tax": r"VAT 20%:\s*EUR\s*([\d,]+\.\d{2})",
        "total": r"Total due:\s*EUR\s*([\d,]+\.\d{2})",
        "amount": r"Amount claimed:\s*EUR\s*([\d,]+\.\d{2})",
        "tax_id": r"Tax ID:\s*(\S+)",
        "bank_account": r"Bank account:\s*(DE[\d ]+)",
        "date": r"Date:\s*(\d{4}-\d{2}-\d{2})",
    }

    def extract(self, doc: Document) -> ExtractedDocument:
        if "CLAIM FORM" in doc.text:
            kind = "claim"
        elif "INVOICE" in doc.text:
            kind = "invoice"
        else:
            kind = "unknown"
        fields: dict[str, FieldValue] = {}
        for name, pattern in self.PATTERNS.items():
            match = re.search(pattern, doc.text)
            if match:
                confidence = doc.confidence_hints.get(name, Decimal("0.98"))
                fields[name] = FieldValue(match.group(1).strip(), confidence)
        return ExtractedDocument(doc.doc_id, kind, fields)


# ------------------------------------------------------------ validation
# Every rule here is plain code with a written reason. A language model
# never decides whether a total adds up or a tax ID is valid. Models
# extract; code validates; people handle the exceptions. That split is
# what makes the system auditable.

def tax_id_checksum_ok(tax_id: str) -> bool:
    """Format: 2 letters plus 9 digits. The last digit is a check digit:
    the sum of the first eight digits, mod 10. (A simplified stand-in for
    the real national schemes, which the production rule pack implements
    per country.)"""
    digits = re.sub(r"\D", "", tax_id)
    if len(digits) != 9:
        return False
    return sum(int(d) for d in digits[:8]) % 10 == int(digits[8])


def validate(extracted: ExtractedDocument, posted: list[Posting]) -> list[Issue]:
    issues: list[Issue] = []
    f = extracted.fields
    if extracted.kind == "unknown":
        issues.append(Issue("classification", "document type not recognised"))
        return issues

    if extracted.kind == "invoice":
        for name in ("vendor", "invoice_number", "total", "tax_id"):
            if name not in f:
                issues.append(Issue("missing field", f"required field {name} was not extracted"))
        if issues:
            return issues

        subtotal = money(f["subtotal"].value.replace(",", "")) if "subtotal" in f else None
        tax = money(f["tax"].value.replace(",", "")) if "tax" in f else None
        total = money(f["total"].value.replace(",", ""))
        if subtotal is not None and tax is not None and subtotal + tax != total:
            issues.append(Issue(
                "totals",
                f"subtotal {subtotal} plus VAT {tax} is {subtotal + tax}, but the document total is {total}",
            ))

        vendor = f["vendor"].value
        master = VENDOR_MASTER.get(vendor)
        if master is None:
            issues.append(Issue("vendor", f"vendor '{vendor}' is not in the vendor master"))
        else:
            if f["tax_id"].value != master["tax_id"]:
                issues.append(Issue("tax id", "tax ID on the document does not match the vendor master"))
            if "bank_account" in f and f["bank_account"].value != master["bank_account"]:
                issues.append(Issue(
                    "bank change",
                    "bank account on the invoice differs from the vendor master. "
                    "Possible fraud pattern: never post, verify by phone on a known number",
                ))
        if not tax_id_checksum_ok(f["tax_id"].value):
            issues.append(Issue("tax id", f"tax ID {f['tax_id'].value} fails its check digit"))

        number = f["invoice_number"].value
        if any(p.vendor == vendor and p.reference == number for p in posted):
            issues.append(Issue("duplicate", f"invoice {number} from {vendor} has already been posted"))

        po_number = f.get("po_number")
        if po_number is not None:
            po = PURCHASE_ORDERS.get(po_number.value)
            if po is None:
                issues.append(Issue("po match", f"purchase order {po_number.value} not found"))
            elif po["vendor"] != vendor:
                issues.append(Issue("po match", f"PO {po_number.value} belongs to {po['vendor']}, not {vendor}"))
            elif po["amount"] != total:
                issues.append(Issue("po match", f"PO amount {po['amount']} does not equal invoice total {total}"))
        else:
            issues.append(Issue("po match", "no PO reference on the invoice", blocking=True))

    if extracted.kind == "claim":
        for name in ("claimant", "policy_number", "amount"):
            if name not in f:
                issues.append(Issue("missing field", f"required field {name} was not extracted"))
    return issues


def low_confidence_fields(extracted: ExtractedDocument) -> list[str]:
    key = KEY_FIELDS.get(extracted.kind, [])
    return [name for name in key
            if name in extracted.fields
            and extracted.fields[name].confidence < CONFIDENCE_THRESHOLD]


# ------------------------------------------------------------ reviewer
# The exception queue is where the humans work. A reviewer sees the page
# image with the uncertain fields highlighted, the rule that failed in
# plain words, and three buttons: correct, reject, approve with a note.
# This demo reviewer encodes the decisions a finance clerk would make on
# these five documents, so the run is reproducible.

def demo_reviewer(extracted: ExtractedDocument, issues: list[Issue],
                  low_conf: list[str], audit: AuditTrail) -> str:
    doc = extracted.doc_id
    rules = {i.rule for i in issues}
    if "duplicate" in rules:
        audit.append("reviewer:clerk-m-rossi", "rejected", doc, "confirmed duplicate of an invoice already posted")
        return "rejected"
    if "bank change" in rules:
        audit.append("reviewer:clerk-m-rossi", "held", doc,
                     "bank detail change: held for a callback verification on the number in the vendor master")
        return "held"
    if "totals" in rules:
        # The clerk reads the printed total on the page, confirms the
        # arithmetic on the document itself is wrong, and sends it back
        # to the supplier rather than paying the wrong amount.
        audit.append("reviewer:clerk-m-rossi", "rejected", doc,
                     "supplier arithmetic error confirmed on the page, returned to supplier for a corrected invoice")
        return "rejected"
    if low_conf:
        # The clerk reads the scanned page and types what the model
        # could not read with confidence. The correction, not the model
        # output, becomes the value of record.
        for name in low_conf:
            audit.append("reviewer:clerk-m-rossi", "field corrected", doc,
                         f"field {name} confirmed by reading the page image")
        if "missing field" in rules:
            audit.append("reviewer:clerk-m-rossi", "field corrected", doc,
                         "policy number supplied from the claim cover letter")
            extracted.fields["policy_number"] = FieldValue("POL-77120", Decimal("1.0"))
        return "corrected"
    audit.append("reviewer:clerk-m-rossi", "approved with note", doc, "reviewed and approved")
    return "corrected"


# ------------------------------------------------------------ pipeline

def process(doc: Document, extractor: RuleBasedExtractor, audit: AuditTrail,
            posted: list[Posting]) -> str:
    audit.append("agent", "received", doc.doc_id, f"arrived via {doc.source}")
    extracted = extractor.extract(doc)
    audit.append("agent", "classified and extracted", doc.doc_id,
                 f"kind={extracted.kind}, {len(extracted.fields)} fields extracted")

    low_conf = low_confidence_fields(extracted)
    issues = validate(extracted, posted)

    if low_conf or issues:
        reasons = [f"low confidence on {name}" for name in low_conf]
        reasons += [f"{i.rule}: {i.message}" for i in issues]
        audit.append("agent", "routed to exception queue", doc.doc_id, "; ".join(reasons))
        outcome = demo_reviewer(extracted, issues, low_conf, audit)
        if outcome in ("rejected", "held"):
            return outcome
        # Corrected by a human: validate again before anything is posted.
        # A correction fixes the field it touches, not the rules around it.
        issues = validate(extracted, posted)
        if issues:
            audit.append("agent", "still failing after correction", doc.doc_id,
                         "; ".join(i.message for i in issues))
            return "held"

    if extracted.kind == "invoice":
        total = money(extracted.fields["total"].value.replace(",", ""))
        posting = Posting(doc.doc_id, extracted.fields["vendor"].value, total,
                          extracted.fields["invoice_number"].value)
    else:
        total = money(extracted.fields["amount"].value.replace(",", ""))
        posting = Posting(doc.doc_id, extracted.fields["claimant"].value, total,
                          extracted.fields.get("claim_number", FieldValue(doc.doc_id, Decimal("1"))).value)
    posted.append(posting)
    audit.append("agent", "posted to ERP", doc.doc_id,
                 f"vendor={posting.vendor}, amount EUR {posting.amount}, reference={posting.reference}")
    return "posted"


# ------------------------------------------------------------ fixtures
# Five documents that between them cover the paths that matter: one clean
# invoice, one supplier arithmetic error, one duplicate, one invoice with
# a changed bank account, and one photographed claim with a field the
# model cannot read confidently.

DOCUMENTS = [
    Document("doc-001", "email", """
INVOICE
From: Alpen Office Supplies AG
Invoice number: INV-1001
Date: 2026-11-10
PO reference: PO-9001
Subtotal: EUR 1,008.33
VAT 20%: EUR 201.67
Total due: EUR 1,210.00
Tax ID: DE123456786
Bank account: DE44 5001 0517 5407 3249 31
""", {}),
    Document("doc-002", "portal", """
INVOICE
From: Bergmann Logistik GmbH
Invoice number: INV-2044
Date: 2026-11-11
PO reference: PO-9002
Subtotal: EUR 4,500.00
VAT 20%: EUR 900.00
Total due: EUR 5,450.00
Tax ID: DE987654324
Bank account: DE89 3704 0044 0532 0130 00
""", {}),
    Document("doc-003", "email", """
INVOICE
From: Alpen Office Supplies AG
Invoice number: INV-1001
Date: 2026-11-10
PO reference: PO-9001
Subtotal: EUR 1,008.33
VAT 20%: EUR 201.67
Total due: EUR 1,210.00
Tax ID: DE123456786
Bank account: DE44 5001 0517 5407 3249 31
""", {}),
    Document("doc-004", "email", """
INVOICE
From: Alpen Office Supplies AG
Invoice number: INV-1009
Date: 2026-11-12
PO reference: PO-9001
Subtotal: EUR 1,008.33
VAT 20%: EUR 201.67
Total due: EUR 1,210.00
Tax ID: DE123456786
Bank account: DE56 1002 0500 9876 5432 10
""", {}),
    Document("doc-005", "scan", """
CLAIM FORM
Claimant: Jonas Weber
Claim number: CLM-2001
Amount claimed: EUR 2,340.00
""", {"amount": Decimal("0.61")}),
]


def main() -> None:
    print("=== Back-Office Document Agent: demo run ===")
    print(f"Extractor: {MODEL_VERSION}")
    print(f"Confidence threshold for key fields: {CONFIDENCE_THRESHOLD}\n")

    audit = AuditTrail()
    extractor = RuleBasedExtractor()
    posted: list[Posting] = []
    results: dict[str, str] = {}
    for doc in DOCUMENTS:
        results[doc.doc_id] = process(doc, extractor, audit, posted)

    print("--- Document outcomes ---")
    for doc_id, outcome in results.items():
        print(f"{doc_id}  {outcome}")
    print("\n--- Postings made to the ERP ---")
    for p in posted:
        print(f"{p.doc_id}  {p.vendor}  EUR {p.amount}  ref {p.reference}")
    print("\n--- Audit trail ---")
    for r in audit.records:
        print(f"#{r['seq']:02d} [{r['actor']}] {r['doc_id']} {r['action']}: {r['detail']}  (hash {r['hash']})")
    print(f"\n{len(audit.records)} audit records. Chain verification: {'PASS' if audit.verify() else 'FAIL'}")


if __name__ == "__main__":
    main()
