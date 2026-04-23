/**
 * PII redaction helpers for persisted logs.
 *
 * The logs/*.jsonl files (and anything we forward to external log aggregators)
 * should not leak user-identifying info in free-text fields. IDs (UUIDs) are
 * kept because they're needed for correlating incidents, but emails, phone
 * numbers, and access tokens are masked.
 *
 * This is opt-in: the AppLoggerService wraps `data.error` and any known
 * free-text fields through `redactPii` before writing. Structured columns
 * like `userId` stay untouched — they're ID references, not PII by themselves.
 */

const EMAIL_RE = /([a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]*)(@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

// International phone (loose): +36, 06, raw 10+ digits
const PHONE_RE = /(?<![\w.+])(\+?\d[\s\d-]{8,}\d)(?![\w.])/g;

// Bearer tokens in strings
const BEARER_RE = /\b(Bearer|Token|Authorization)\s+[A-Za-z0-9._~+/=-]{20,}/gi;

// Long token-like strings (32+ alphanumeric chars) — defensive catch-all.
// Tuned to miss UUIDs (36 chars with dashes) while catching raw access tokens
// that tend to be 40+ char hex/base64.
const TOKEN_RE = /\b([A-Za-z0-9_\-]{40,})\b/g;

/**
 * Redact PII from a free-text string. Returns the string with:
 * - Emails: `f***@example.com` (first char + domain)
 * - Phone numbers: `+36***1234` (first 3 + last 4)
 * - Bearer/Token/Authorization headers: keyword + `***`
 * - Long token-like sequences: first 4 chars + `***` + last 4
 */
export function redactPii(value: string): string {
  if (!value) return value;

  let s = value;

  s = s.replace(EMAIL_RE, (_m, first: string, _rest: string, domain: string) => {
    return `${first}***${domain}`;
  });

  s = s.replace(BEARER_RE, (_m, keyword: string) => `${keyword} ***`);

  s = s.replace(PHONE_RE, (m: string) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length < 9) return m; // too short to be a phone — keep as-is
    return `${m.slice(0, 3)}***${digits.slice(-4)}`;
  });

  s = s.replace(TOKEN_RE, (m: string) => {
    // Skip UUIDs (have dashes in specific positions)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m)) {
      return m;
    }
    return `${m.slice(0, 4)}***${m.slice(-4)}`;
  });

  return s;
}

/**
 * Recursively walk a JSON-serializable value and apply `redactPii` to any
 * string it finds. Leaves numbers, booleans, nulls, arrays, and objects
 * structurally intact. Object keys are NOT redacted (they're field names).
 */
export function redactPiiDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactPii(value);
  if (Array.isArray(value)) return value.map(redactPiiDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactPiiDeep(v);
    }
    return out;
  }
  return value;
}
