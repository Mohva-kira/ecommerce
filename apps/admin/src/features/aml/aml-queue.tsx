import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { ColumnDef } from '@tanstack/react-table';
import { SCREENING_DECISION, SCREENING_TYPE, type ScreeningDecision, type ScreeningType } from '@corridor/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { ApiClientError } from '@/api/client';
import { amlApi } from '@/api/endpoints';
import { queryKeys } from '@/api/query-keys';
import type { AmlAlertListItem, AmlAlertQuery } from '@/api/types/admin-api.types';
import { CursorPager, DataTable } from '@/components/data/data-table';
import { MonoId } from '@/components/data/money';
import { Badge, type BadgeTone } from '@/components/data/status-badge';
import { Card, Field, PageHeader, Select } from '@/components/ui/primitives';
import { formatDateTimeUtc } from '@/lib/format';
import { useCursorPagination } from '@/lib/use-cursor-pagination';

/**
 * The AML arbitration queue.
 *
 * Defaults to `POTENTIAL_MATCH`: that is the queue requiring a human. `CLEAR` is
 * settled, `CONFIRMED_MATCH` is already acted on, and `ERROR` is treated by the
 * compliance service exactly like `POTENTIAL_MATCH` (fail-closed — an unreachable
 * screening provider must never let a transfer through), so it belongs in the same
 * work queue and is shown with the same warning tone.
 */

export const SCREENING_TONE: Readonly<Record<ScreeningDecision, BadgeTone>> = {
  [SCREENING_DECISION.CLEAR]: 'success',
  [SCREENING_DECISION.POTENTIAL_MATCH]: 'warning',
  [SCREENING_DECISION.CONFIRMED_MATCH]: 'error',
  // Fail-closed: an error is an unresolved potential match, not a pass.
  [SCREENING_DECISION.ERROR]: 'warning',
};

export function AmlQueue(): ReactNode {
  const navigate = useNavigate();
  const pagination = useCursorPagination();
  const [decision, setDecision] = useState<ScreeningDecision | ''>(
    SCREENING_DECISION.POTENTIAL_MATCH,
  );
  const [screeningType, setScreeningType] = useState<ScreeningType | ''>('');

  const query: AmlAlertQuery = {
    ...(decision === '' ? {} : { decision }),
    ...(screeningType === '' ? {} : { screeningType }),
    ...(pagination.cursor === undefined ? {} : { cursor: pagination.cursor }),
    limit: 25,
  };

  const alerts = useQuery({
    queryKey: queryKeys.aml.list(query),
    queryFn: () => amlApi.list(query),
  });

  const columns = useMemo<readonly ColumnDef<AmlAlertListItem, unknown>[]>(
    () => [
      {
        id: 'score',
        header: 'Score',
        accessorFn: (row) => row.score,
        cell: ({ row }) => (
          <span
            className={
              row.original.score >= 85
                ? 'block text-right font-mono tabular-nums text-state-error'
                : 'block text-right font-mono tabular-nums text-admin-text'
            }
          >
            {String(row.original.score)}
          </span>
        ),
      },
      {
        id: 'subjectName',
        header: 'Sujet',
        accessorFn: (row) => row.subjectName,
        cell: ({ row }) => row.original.subjectName,
      },
      {
        id: 'screeningType',
        header: 'Type',
        accessorFn: (row) => row.screeningType,
        cell: ({ row }) => <Badge label={row.original.screeningType} />,
      },
      {
        id: 'decision',
        header: 'Decision',
        accessorFn: (row) => row.decision,
        cell: ({ row }) => (
          <Badge label={row.original.decision} tone={SCREENING_TONE[row.original.decision]} />
        ),
      },
      {
        id: 'listsHit',
        header: 'Listes touchees',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-sm text-admin-text">
            {row.original.listsHit.join(', ')}
          </span>
        ),
      },
      {
        id: 'txId',
        header: 'Transaction',
        enableSorting: false,
        cell: ({ row }) => <MonoId value={row.original.txId} truncate />,
      },
      {
        id: 'screenedAt',
        header: 'Screening',
        accessorFn: (row) => row.screenedAt,
        cell: ({ row }) => (
          <span className="font-mono text-admin-text-muted">
            {formatDateTimeUtc(row.original.screenedAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const items = alerts.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Alertes LBC/FT"
        description="Correspondances potentielles de listes de sanctions a arbitrer. Un screening en erreur est traite comme une correspondance potentielle : fail-closed."
      />

      <Card className="mb-3" bodyClassName="flex flex-wrap items-end gap-3">
        <Field label="Decision" htmlFor="aml-filter-decision">
          <Select
            id="aml-filter-decision"
            value={decision}
            onChange={(event) => {
              setDecision(event.target.value as ScreeningDecision | '');
              pagination.reset();
            }}
          >
            <option value="">Toutes</option>
            {Object.values(SCREENING_DECISION).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Type de screening" htmlFor="aml-filter-type">
          <Select
            id="aml-filter-type"
            value={screeningType}
            onChange={(event) => {
              setScreeningType(event.target.value as ScreeningType | '');
              pagination.reset();
            }}
          >
            <option value="">Tous</option>
            {Object.values(SCREENING_TYPE).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </Field>
      </Card>

      <DataTable<AmlAlertListItem>
        label="Alertes LBC/FT"
        data={items}
        columns={columns}
        isLoading={alerts.isLoading}
        errorMessage={alerts.error instanceof ApiClientError ? alerts.error.message : undefined}
        onRetry={() => {
          void alerts.refetch();
        }}
        emptyMessage="Aucune alerte dans cette file."
        getRowId={(row) => row.alertId}
        initialSorting={[{ id: 'score', desc: true }]}
        onRowClick={(row) => {
          void navigate({ to: '/aml/$alertId', params: { alertId: row.alertId } });
        }}
      />

      <CursorPager
        itemCount={items.length}
        hasPrevious={pagination.hasPrevious}
        hasMore={alerts.data?.hasMore ?? false}
        onPrevious={pagination.previous}
        onNext={() => {
          pagination.next(alerts.data?.nextCursor ?? null);
        }}
      />
    </>
  );
}
