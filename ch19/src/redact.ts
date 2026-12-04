// redact.ts
// PII redaction that runs before any text reaches a model provider.
// Honest limit: regex redaction catches known shapes. An email has a
// shape; a name in a sentence does not. One layer, not a guarantee.
export interface Finding {
  type: string;        // e.g. "email", "card", "phone", "iban", "account"
  count: number;       // how many matches of this type were replaced
  placeholder: string; // the placeholder that replaced them
}
export interface RedactionResult {
  text: string;          // the redacted text, safe to send onward
  findings: Finding[];   // what was found, for the audit log (never the values)
}
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// IBAN: country code, two check digits, then 4 to 30 alphanumeric
// characters, often in groups of four. Format check only, no mod-97
// checksum, so an invalid but well formed IBAN is still redacted.
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?\d{1,3})?\b/g;
// Card candidates: 13 to 19 digits, optionally grouped in fours.
// Confirmed with the Luhn check, so random digit strings survive.
const CARD_CANDIDATE_RE = /\b(?:\d[ -]?){12,18}\d\b/g;
// Phone numbers in common international formats: +country code, or
// a national number with spaces, dashes or brackets, 7 to 15 digits.
const PHONE_RE = /(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)[ .-]?)?\d{3,4}[ .-]\d{3,4}(?:[ .-]\d{2,4})?\b/g;
// A long digit run introduced as an account number, e.g. "account
// number 88342100712". Group 1 is the label, group 2 the digits.
const ACCOUNT_RE = /\b((?:account|acct|a\/c)(?:\s+(?:number|no\.?))?[:\s#]*)(\d{6,20})\b/gi;
// Luhn check: walk the digits from the right, double every second
// one, subtract 9 from any doubled value over 9, total divides by 10.
export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48; // '0' is 48
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length >= 13 && sum % 10 === 0;
}
function countAndReplace(
  text: string,
  re: RegExp,
  placeholder: string,
  keep?: (match: string) => boolean
): { text: string; count: number } {
  let count = 0;
  const out = text.replace(re, (match) => {
    if (keep && !keep(match)) return match;
    count++;
    return placeholder;
  });
  return { text: out, count };
}
export function redactPII(input: string): RedactionResult {
  const findings: Finding[] = [];
  let text = input;
  const add = (type: string, placeholder: string, count: number) => {
    if (count > 0) findings.push({ type, count, placeholder });
  };
  // Order matters: email and IBAN first (most specific shapes), then
  // cards confirmed by Luhn, then phones, then labelled accounts.
  let r = countAndReplace(text, EMAIL_RE, "[EMAIL]");
  text = r.text; add("email", "[EMAIL]", r.count);
  r = countAndReplace(text, IBAN_RE, "[IBAN]");
  text = r.text; add("iban", "[IBAN]", r.count);
  r = countAndReplace(text, CARD_CANDIDATE_RE, "[CARD]",
    (m) => luhnValid(m.replace(/[ -]/g, "")));
  text = r.text; add("card", "[CARD]", r.count);

  r = countAndReplace(text, PHONE_RE, "[PHONE]",
    (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 7 && digits.length <= 15;
    });
  text = r.text; add("phone", "[PHONE]", r.count);

  // Account numbers keep their label, only the digits are replaced.
  let accountCount = 0;
  text = text.replace(ACCOUNT_RE, (_m, prefix: string) => {
    accountCount++;
    return `${prefix}[ACCOUNT]`;
  });
  add("account", "[ACCOUNT]", accountCount);

  return { text, findings };
}
