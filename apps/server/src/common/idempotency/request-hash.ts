/**
 * Canonical request hashing, so "same key, different body" is detectable.
 *
 * JCS-style (RFC 8785) canonical JSON: object keys sorted, no insignificant
 * whitespace, deterministic number and string forms. Without canonicalisation,
 * `{"a":1,"b":2}` and `{"b":2,"a":1}` hash differently and a legitimate retry from
 * a client that reserialised its body would be rejected as key reuse.
 */
import { createHash } from 'node:crypto';

/** Sorts keys recursively and drops `undefined`, which JSON has no form for. */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    // Integral doubles canonicalise without a trailing ".0", per RFC 8785.
    return Number.isInteger(value) ? value.toFixed(0) : JSON.stringify(value);
  }
  if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      // Sorted by UTF-16 code unit, which is what RFC 8785 specifies.
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);
    return `{${entries.join(',')}}`;
  }
  return 'null';
}

/**
 * The hash bound to an idempotency record.
 *
 * Method and path are included: the same UUID replayed against a different
 * endpoint is a different request, and silently replaying the first response would
 * be worse than refusing.
 */
export function requestHash(input: {
  method: string;
  path: string;
  body: unknown;
}): string {
  const canonical = canonicalize({
    method: input.method.toUpperCase(),
    path: input.path,
    body: input.body ?? null,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
