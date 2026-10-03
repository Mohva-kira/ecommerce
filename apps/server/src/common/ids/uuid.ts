/**
 * UUIDv7 generation. Version 7 specifically (architecture.md invariant #1): the
 * first 48 bits are a Unix millisecond timestamp, so ids sort chronologically and
 * index without page splits. A v4 id would scatter every insert across the B-tree
 * and would give no natural ordering for the transfer history.
 */
import { v7 as uuidv7, validate as uuidValidate, version as uuidVersion } from 'uuid';

export function newId(): string {
  return uuidv7();
}

export function isUuidV7(value: string): boolean {
  return uuidValidate(value) && uuidVersion(value) === 7;
}

/** Extracts the embedded millisecond timestamp, used by the DLQ and audit views. */
export function uuidV7Timestamp(value: string): Date | null {
  if (!isUuidV7(value)) return null;
  const hex = value.replace(/-/g, '').slice(0, 12);
  return new Date(Number.parseInt(hex, 16));
}
