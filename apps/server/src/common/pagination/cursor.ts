/**
 * Cursor pagination over UUIDv7 ids.
 *
 * Offset pagination is wrong here: the transfer list is written to constantly, so
 * `OFFSET 25` silently skips or repeats rows between pages. UUIDv7 is monotonic, so
 * "everything before this id" is a stable, index-friendly cursor.
 */
import { ValidationError } from '../errors/domain-error';
import { isUuidV7 } from '../ids/uuid';

export interface CursorPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;

export function normalizeLimit(limit?: number): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new ValidationError('limit must be a positive integer');
  }
  return Math.min(limit, MAX_PAGE_SIZE);
}

export function parseCursor(cursor?: string): string | undefined {
  if (cursor === undefined || cursor === '') return undefined;
  if (!isUuidV7(cursor)) throw new ValidationError('cursor must be a UUIDv7 id');
  return cursor;
}

/**
 * Builds a page from `limit + 1` rows fetched by the caller. Fetching one extra row
 * is how `hasMore` is known without a second COUNT query, which on a large table
 * costs more than the page itself.
 */
export function buildPage<T extends { id: string }>(
  rows: readonly T[],
  limit: number,
): CursorPage<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return {
    items,
    nextCursor: hasMore && last !== undefined ? last.id : null,
    hasMore,
  };
}

/** Prisma `cursor`/`skip` fragment for a descending-id listing. */
export function prismaCursor(cursor: string | undefined): {
  cursor?: { id: string };
  skip?: number;
} {
  // `skip: 1` excludes the cursor row itself, which the client already received.
  return cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 };
}
