import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button, EmptyState, ErrorState, Spinner, cx } from '@/components/ui/primitives';

/**
 * The dense data grid.
 *
 * Density is from context/ui-context.md, "Conventions Admin": rows at most `h-10`,
 * `text-sm`, `px-3`. The priority is how much information fits on screen without
 * scrolling, because a compliance analyst reads a queue, not a landing page.
 *
 * Sorting is client-side over the current page. That is honest about what it does:
 * the server paginates by cursor over UUIDv7 order, so a "global sort" from the
 * client would silently sort 25 of 4 000 rows and read as if it had sorted all of
 * them. Server-side ordering belongs in the query when a screen needs it.
 */

export interface DataTableProps<TRow> {
  readonly data: readonly TRow[];
  readonly columns: readonly ColumnDef<TRow, unknown>[];
  readonly isLoading?: boolean;
  readonly errorMessage?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly emptyMessage?: string;
  readonly getRowId?: (row: TRow) => string;
  readonly onRowClick?: ((row: TRow) => void) | undefined;
  /** Highlights the row currently open in a side panel. */
  readonly selectedRowId?: string | undefined;
  readonly enableRowSelection?: boolean;
  readonly rowSelection?: RowSelectionState;
  readonly onRowSelectionChange?: (next: RowSelectionState) => void;
  readonly initialSorting?: SortingState;
  /** `aria-label` for the table, since these grids carry no visible caption. */
  readonly label: string;
}

export function DataTable<TRow>({
  data,
  columns,
  isLoading = false,
  errorMessage,
  onRetry,
  emptyMessage = 'Aucun resultat.',
  getRowId,
  onRowClick,
  selectedRowId,
  enableRowSelection = false,
  rowSelection,
  onRowSelectionChange,
  initialSorting = [],
  label,
}: DataTableProps<TRow>): ReactNode {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);

  const table = useReactTable<TRow>({
    data: data as TRow[],
    columns: columns as ColumnDef<TRow, unknown>[],
    state: {
      sorting,
      ...(rowSelection === undefined ? {} : { rowSelection }),
    },
    onSortingChange: setSorting,
    enableRowSelection,
    onRowSelectionChange: (updater) => {
      if (onRowSelectionChange === undefined) return;
      const next = typeof updater === 'function' ? updater(rowSelection ?? {}) : updater;
      onRowSelectionChange(next);
    },
    ...(getRowId === undefined ? {} : { getRowId: (row: TRow) => getRowId(row) }),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  if (errorMessage !== undefined) {
    return <ErrorState message={errorMessage} onRetry={onRetry} />;
  }

  return (
    <div className="overflow-x-auto rounded-md border border-admin-border bg-admin-surface">
      <table aria-label={label} className="w-full border-collapse text-sm">
        <thead className="bg-admin-surface-muted">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id} className="h-10">
              {headerGroup.headers.map((header) => {
                const canSort = header.column.getCanSort();
                const sortDirection = header.column.getIsSorted();
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={
                      sortDirection === 'asc'
                        ? 'ascending'
                        : sortDirection === 'desc'
                          ? 'descending'
                          : canSort
                            ? 'none'
                            : undefined
                    }
                    className="border-b border-admin-border px-3 text-left align-middle text-sm font-semibold text-admin-text-muted"
                  >
                    {canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="inline-flex items-center gap-1 hover:text-admin-text"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sortDirection === 'asc' ? (
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        ) : sortDirection === 'desc' ? (
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        ) : null}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {isLoading ? (
            <tr>
              <td colSpan={table.getAllLeafColumns().length}>
                <Spinner />
              </td>
            </tr>
          ) : table.getRowModel().rows.length === 0 ? (
            <tr>
              <td colSpan={table.getAllLeafColumns().length}>
                <EmptyState message={emptyMessage} />
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row, index) => (
              <tr
                key={row.id}
                onClick={onRowClick === undefined ? undefined : () => onRowClick(row.original)}
                className={cx(
                  'h-10 border-b border-admin-border',
                  index % 2 === 1 ? 'bg-admin-surface-muted/60' : 'bg-admin-surface',
                  onRowClick === undefined ? undefined : 'cursor-pointer hover:bg-admin-surface-muted',
                  selectedRowId !== undefined && selectedRowId === row.id
                    ? 'outline outline-1 -outline-offset-1 outline-accent-primary'
                    : undefined,
                )}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-3 align-middle text-admin-text">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Cursor pagination controls.
 *
 * Deliberately no page numbers: a cursor-paginated list has no total, and
 * inventing "page 7 of 40" would be a lie the UI cannot back up.
 */
export function CursorPager({
  hasPrevious,
  hasMore,
  onPrevious,
  onNext,
  itemCount,
}: {
  readonly hasPrevious: boolean;
  readonly hasMore: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly itemCount: number;
}): ReactNode {
  return (
    <div className="mt-2 flex items-center justify-between">
      <p className="text-sm text-admin-text-muted">
        {itemCount === 0 ? 'Aucune ligne' : `${String(itemCount)} ligne(s) affichee(s)`}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          onClick={onPrevious}
          disabled={!hasPrevious}
          icon={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}
        >
          Precedent
        </Button>
        <Button variant="secondary" onClick={onNext} disabled={!hasMore}>
          Suivant
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
