import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { useNavigate } from '@tanstack/react-router';
import { DOC_REVIEW_STATUS, KYC_TIER, type DocReviewStatus, type KycTier } from '@corridor/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { kycApi } from '@/api/endpoints';
import { queryKeys } from '@/api/query-keys';
import type { KycReviewListItem, KycReviewQuery } from '@/api/types/admin-api.types';
import { ApiClientError } from '@/api/client';
import { Badge } from '@/components/data/status-badge';
import { CursorPager, DataTable } from '@/components/data/data-table';
import { MonoId } from '@/components/data/money';
import { Card, Field, PageHeader, Select } from '@/components/ui/primitives';
import { formatDateTimeUtc, formatDuration } from '@/lib/format';
import { useCursorPagination } from '@/lib/use-cursor-pagination';

/**
 * The KYC Tier 2 review queue.
 *
 * Filtered by `reviewStatus` and tier, because the queue an analyst works is
 * `PENDING_REVIEW`, while an officer auditing past decisions wants `APPROVED` or
 * `REJECTED`. The default is the work queue, not "everything": a queue that opens
 * on 4 000 historical rows is not a queue.
 *
 * Oldest first, by waiting time. A review queue that sorts newest-first starves
 * its oldest case, which is the one closest to breaching a service commitment.
 */

const REVIEW_STATUS_TONE: Readonly<
  Record<DocReviewStatus, 'neutral' | 'progress' | 'success' | 'error' | 'warning'>
> = {
  [DOC_REVIEW_STATUS.UPLOADED]: 'neutral',
  [DOC_REVIEW_STATUS.PENDING_REVIEW]: 'warning',
  [DOC_REVIEW_STATUS.APPROVED]: 'success',
  [DOC_REVIEW_STATUS.REJECTED]: 'error',
};

export function KycQueue(): ReactNode {
  const navigate = useNavigate();
  const pagination = useCursorPagination();
  const [reviewStatus, setReviewStatus] = useState<DocReviewStatus | ''>(
    DOC_REVIEW_STATUS.PENDING_REVIEW,
  );
  const [tier, setTier] = useState<KycTier | ''>('');

  const query: KycReviewQuery = {
    ...(reviewStatus === '' ? {} : { reviewStatus }),
    ...(tier === '' ? {} : { tier }),
    ...(pagination.cursor === undefined ? {} : { cursor: pagination.cursor }),
    limit: 25,
  };

  const reviews = useQuery({
    queryKey: queryKeys.kyc.list(query),
    queryFn: () => kycApi.list(query),
  });

  const columns = useMemo<readonly ColumnDef<KycReviewListItem, unknown>[]>(
    () => [
      {
        id: 'waitingSeconds',
        header: 'En attente',
        accessorFn: (row) => row.waitingSeconds,
        cell: ({ row }) => (
          <span
            className={
              row.original.waitingSeconds > 172_800
                ? 'font-mono tabular-nums text-state-warning'
                : 'font-mono tabular-nums text-admin-text'
            }
            title="Au-dela de 48 h, le dossier est signale."
          >
            {formatDuration(row.original.waitingSeconds)}
          </span>
        ),
      },
      {
        id: 'phoneE164',
        header: 'Telephone',
        accessorFn: (row) => row.phoneE164,
        cell: ({ row }) => <MonoId value={row.original.phoneE164} />,
      },
      {
        id: 'fullName',
        header: 'Nom',
        accessorFn: (row) => row.fullName ?? '',
        cell: ({ row }) => row.original.fullName ?? '—',
      },
      {
        id: 'tiers',
        header: 'Palier',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-admin-text">
            {row.original.currentTier} → {row.original.requestedTier}
          </span>
        ),
      },
      {
        id: 'reviewStatus',
        header: 'Statut revue',
        accessorFn: (row) => row.reviewStatus,
        cell: ({ row }) => (
          <Badge
            label={row.original.reviewStatus}
            tone={REVIEW_STATUS_TONE[row.original.reviewStatus]}
          />
        ),
      },
      {
        id: 'kycStatus',
        header: 'Statut KYC',
        accessorFn: (row) => row.kycStatus,
        cell: ({ row }) => <Badge label={row.original.kycStatus} />,
      },
      {
        id: 'documentCount',
        header: 'Pieces',
        accessorFn: (row) => row.documentCount,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {String(row.original.documentCount)}
          </span>
        ),
      },
      {
        id: 'submittedAt',
        header: 'Soumis le',
        accessorFn: (row) => row.submittedAt,
        cell: ({ row }) => (
          <span className="font-mono text-admin-text-muted">
            {formatDateTimeUtc(row.original.submittedAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const items = reviews.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="File de revue KYC"
        description="Dossiers Tier 2 en attente d'arbitrage. Chaque consultation de piece d'identite est journalisee au registre d'audit."
      />

      <Card className="mb-3" bodyClassName="flex flex-wrap items-end gap-3">
        <Field label="Statut de revue" htmlFor="kyc-filter-status">
          <Select
            id="kyc-filter-status"
            value={reviewStatus}
            onChange={(event) => {
              setReviewStatus(event.target.value as DocReviewStatus | '');
              pagination.reset();
            }}
          >
            <option value="">Tous</option>
            {Object.values(DOC_REVIEW_STATUS).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Palier demande" htmlFor="kyc-filter-tier">
          <Select
            id="kyc-filter-tier"
            value={tier}
            onChange={(event) => {
              setTier(event.target.value as KycTier | '');
              pagination.reset();
            }}
          >
            <option value="">Tous</option>
            {Object.values(KYC_TIER).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        </Field>
      </Card>

      <DataTable<KycReviewListItem>
        label="File de revue KYC"
        data={items}
        columns={columns}
        isLoading={reviews.isLoading}
        errorMessage={reviews.error instanceof ApiClientError ? reviews.error.message : undefined}
        onRetry={() => {
          void reviews.refetch();
        }}
        emptyMessage="Aucun dossier dans cette file."
        getRowId={(row) => row.userId}
        initialSorting={[{ id: 'waitingSeconds', desc: true }]}
        onRowClick={(row) => {
          void navigate({ to: '/kyc/$userId', params: { userId: row.userId } });
        }}
      />

      <CursorPager
        itemCount={items.length}
        hasPrevious={pagination.hasPrevious}
        hasMore={reviews.data?.hasMore ?? false}
        onPrevious={pagination.previous}
        onNext={() => {
          pagination.next(reviews.data?.nextCursor ?? null);
        }}
      />
    </>
  );
}
