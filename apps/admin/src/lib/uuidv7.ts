/**
 * UUIDv7 generator for `Idempotency-Key` headers.
 *
 * architecture.md invariant #1 requires a UUIDv7 on every financial mutation, and
 * the key must be generated once, before the request, so that a retry — a double
 * click, a lost response, a React Query retry — reuses the SAME key and the
 * server replays its recorded outcome instead of refunding twice.
 *
 * Layout (RFC 9562): 48-bit big-endian Unix millisecond timestamp, 4-bit version
 * 7, 12 bits of randomness, 2-bit variant 0b10, 62 bits of randomness. Version 7
 * specifically because it sorts chronologically, which is also what makes the
 * cursor pagination order stable.
 */
export function uuidv7(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  const timestamp = BigInt(Date.now());
  for (let index = 0; index < 6; index += 1) {
    // Big-endian: the most significant byte of the 48-bit timestamp goes first.
    const shift = BigInt(8 * (5 - index));
    bytes[index] = Number((timestamp >> shift) & 0xffn);
  }

  // Version 7 in the high nibble of byte 6.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  // Variant 0b10 in the two high bits of byte 8.
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}
