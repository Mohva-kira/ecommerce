/**
 * UUIDv7 generator.
 *
 * architecture.md invariant #1 requires an `Idempotency-Key` in UUIDv7 form on every
 * financial mutation, and progress-tracker.md records the acted decision that the
 * key is generated **when the conversational transfer flow starts** and reused
 * verbatim across every retry. A v4 would satisfy uniqueness but not the second
 * property the server relies on: v7 is timestamp-ordered, so keys and ids sort
 * chronologically and index well without a separate sequence.
 *
 * Layout (RFC 9562 section 5.7), 128 bits:
 *
 *   0                   1                   2                   3
 *   | unix_ts_ms (48 bits)                          | ver | rand_a |
 *   | var | rand_b (62 bits)                                       |
 *
 *   bytes 0..5   big-endian Unix milliseconds
 *   byte  6      high nibble = 0b0111 (version 7), low nibble = random
 *   byte  7      random
 *   byte  8      two high bits = 0b10 (RFC 4122 variant), rest random
 *   bytes 9..15  random
 *
 * Randomness comes from `expo-crypto`, which is a CSPRNG on both platforms.
 * `Math.random()` is not acceptable here: a predictable idempotency key would let a
 * caller collide with another user's in-flight mutation.
 *
 * Monotonicity inside a single millisecond is handled by `rand_a`/`rand_b` being
 * freshly random for each call, which is the "Method 3 — Replace Leftmost Random
 * Bits with Increased Clock Precision" alternative's weaker but sufficient sibling:
 * two keys minted in the same millisecond are distinct with overwhelming
 * probability, and the server's unique index is the actual guarantee of
 * exactly-once, not the ordering.
 */
import { getRandomBytes } from 'expo-crypto';

const HEX = '0123456789abcdef';

/** 48 bits of milliseconds overflow in the year 10889; assert rather than truncate. */
const MAX_UNIX_TS_MS = 0xffffffffffff;

function toHex(byte: number): string {
  return `${HEX[(byte >> 4) & 0x0f] ?? '0'}${HEX[byte & 0x0f] ?? '0'}`;
}

/**
 * Mints a UUIDv7.
 *
 * @param nowMs Injectable clock, for deterministic tests. Defaults to `Date.now()`.
 * @param randomBytes Injectable entropy source, for deterministic tests.
 */
export function uuidV7(
  nowMs: number = Date.now(),
  randomBytes: (byteCount: number) => Uint8Array = getRandomBytes,
): string {
  if (!Number.isInteger(nowMs) || nowMs < 0 || nowMs > MAX_UNIX_TS_MS) {
    throw new RangeError(`timestamp out of UUIDv7 range: ${nowMs}`);
  }

  const bytes = new Uint8Array(16);

  // bytes 0..5 — big-endian 48-bit millisecond timestamp. Built by repeated integer
  // division rather than bit shifts: `>>` coerces to int32 and would silently drop
  // everything above 2^31, which is every timestamp since 1970 + 25 days.
  let remaining = nowMs;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }

  const entropy = randomBytes(10);
  if (entropy.length < 10) {
    throw new Error('the random source returned fewer bytes than requested');
  }
  for (let index = 0; index < 10; index += 1) {
    bytes[6 + index] = entropy[index] ?? 0;
  }

  // byte 6 — version nibble 7 in the high half, random in the low half.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  // byte 8 — RFC 4122 variant bits 0b10 in the two high bits.
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, toHex).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

/** Reads back the millisecond timestamp a UUIDv7 was minted at. */
export function uuidV7Timestamp(uuid: string): number {
  const hex = uuid.replace(/-/g, '').slice(0, 12);
  if (hex.length !== 12 || !/^[0-9a-f]{12}$/i.test(hex)) {
    throw new TypeError(`not a UUIDv7: ${uuid}`);
  }
  return Number.parseInt(hex, 16);
}
