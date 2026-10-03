/**
 * BigInt -> decimal string on the way out.
 *
 * `JSON.stringify` throws on a BigInt ("Do not know how to serialize a BigInt"),
 * and converting to a JSON number would silently lose precision above 2^53. A
 * decimal string keeps the exact minor-unit integer, which is the convention
 * @corridor/shared `minorUnitsSchema` expects on the other end.
 */

export type JsonSafe =
  | string
  | number
  | boolean
  | null
  | JsonSafe[]
  | { [key: string]: JsonSafe };

/**
 * Deep-converts BigInt to string and Date to ISO-8601, leaving everything else
 * untouched. Runs once, in the response interceptor, so no handler has to remember.
 */
export function serializeBigInt(value: unknown): JsonSafe {
  if (typeof value === 'bigint') return value.toString();
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serializeBigInt);
  if (value instanceof Map) {
    const out: Record<string, JsonSafe> = {};
    for (const [k, v] of value.entries()) out[String(k)] = serializeBigInt(v);
    return out;
  }
  if (value instanceof Set) return [...value].map(serializeBigInt);
  if (typeof value === 'object') {
    const out: Record<string, JsonSafe> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeBigInt(v);
    }
    return out;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  // Functions and symbols have no JSON representation; dropping them is correct.
  return null;
}
