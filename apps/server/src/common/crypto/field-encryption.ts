/**
 * Field-level encryption for secrets that must be recoverable (a TOTP seed has to be
 * read back to verify a code, so unlike a password it cannot be hashed).
 *
 * AES-256-GCM with a fresh random IV per value. GCM is authenticated: a ciphertext that
 * was modified at rest fails to decrypt instead of decrypting to attacker-influenced
 * garbage, which matters for a value that gates admin login.
 *
 * Layout of the stored string: base64( iv(12) | authTag(16) | ciphertext ).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function encryptField(plaintext: string, key: Buffer): string {
  if (key.length !== 32) throw new Error('field encryption key must be 32 bytes');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decryptField(encoded: string, key: Buffer): string {
  if (key.length !== 32) throw new Error('field encryption key must be 32 bytes');
  const raw = Buffer.from(encoded, 'base64');
  if (raw.length <= IV_BYTES + TAG_BYTES) throw new Error('encrypted field is truncated');
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
