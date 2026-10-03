import { useCallback, useState } from 'react';

/**
 * Cursor pagination state.
 *
 * The API paginates forward by opaque cursor (UUIDv7 order), which gives no way
 * to compute a previous cursor. So "previous" is implemented by keeping the
 * cursors already visited on a stack. That is the honest model: you can go back
 * where you have been, and there is no page number because there is no total.
 */
export interface CursorPagination {
  readonly cursor: string | undefined;
  readonly hasPrevious: boolean;
  next(nextCursor: string | null): void;
  previous(): void;
  /** Called whenever a filter changes: a cursor from the old filter is meaningless. */
  reset(): void;
}

export function useCursorPagination(): CursorPagination {
  const [stack, setStack] = useState<readonly (string | undefined)[]>([undefined]);

  const next = useCallback((nextCursor: string | null): void => {
    if (nextCursor === null) return;
    setStack((current) => [...current, nextCursor]);
  }, []);

  const previous = useCallback((): void => {
    setStack((current) => (current.length <= 1 ? current : current.slice(0, -1)));
  }, []);

  const reset = useCallback((): void => {
    setStack([undefined]);
  }, []);

  return {
    cursor: stack[stack.length - 1],
    hasPrevious: stack.length > 1,
    next,
    previous,
    reset,
  };
}
