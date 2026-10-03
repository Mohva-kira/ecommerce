import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { CURRENCY } from '@corridor/shared';
import { ApiClientError } from '@/api/client';
import { kycApi } from '@/api/endpoints';
import { queryKeys } from '@/api/query-keys';
import { AmountCell } from '@/components/data/money';
import { Badge } from '@/components/data/status-badge';
import {
  Card,
  DescriptionItem,
  ErrorState,
  PageHeader,
  Spinner,
} from '@/components/ui/primitives';
import { formatDateTimeUtc } from '@/lib/format';
import { DocumentViewer } from './document-viewer';
import { KycDecisionPanel } from './kyc-decision-forms';

/** A single KYC case: identity, allowance, documents, decision, history. */
export function KycReviewDetail({ userId }: { readonly userId: string }): ReactNode {
  const review = useQuery({
    queryKey: queryKeys.kyc.detail(userId),
    queryFn: () => kycApi.detail(userId),
  });

  if (review.isLoading) return <Spinner label="Chargement du dossier…" />;
  if (review.isError) {
    return (
      <ErrorState
        message={
          review.error instanceof ApiClientError
            ? review.error.message
            : 'Dossier KYC introuvable.'
        }
        onRetry={() => {
          void review.refetch();
        }}
      />
    );
  }

  const detail = review.data;
  if (detail === undefined) return <ErrorState message="Dossier KYC introuvable." />;

  return (
    <>
      <Link
        to="/kyc"
        className="mb-2 inline-flex items-center gap-1 text-sm text-admin-text-muted hover:text-admin-text"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Retour a la file
      </Link>

      <PageHeader
        title={`Dossier KYC — ${detail.firstName ?? ''} ${detail.lastName ?? ''}`.trim()}
        description={`Palier ${detail.currentTier} → ${detail.requestedTier}, soumis le ${formatDateTimeUtc(detail.submittedAt)}.`}
      />

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <div className="flex flex-col gap-3 xl:col-span-2">
          <Card title="Identite declaree">
            <dl className="grid grid-cols-2 gap-x-6 md:grid-cols-3">
              <DescriptionItem label="Identifiant" value={detail.userId} mono />
              <DescriptionItem label="Telephone" value={detail.phoneE164} mono />
              <DescriptionItem label="Email" value={detail.email ?? '—'} />
              <DescriptionItem label="Date de naissance" value={detail.dateOfBirth ?? '—'} mono />
              <DescriptionItem label="Pays de residence" value={detail.countryOfResidence} mono />
              <DescriptionItem
                label="Statut du compte"
                value={<Badge label={detail.status} />}
              />
              <DescriptionItem label="Statut KYC" value={<Badge label={detail.kycStatus} />} />
              <DescriptionItem
                label="Statut de revue"
                value={<Badge label={detail.reviewStatus} tone="warning" />}
              />
            </dl>
          </Card>

          <DocumentViewer documents={detail.documents} />

          <Card title="Plafond en cours (XOF)">
            <table className="w-full text-sm">
              <thead className="bg-admin-surface-muted">
                <tr className="h-10">
                  <th scope="col" className="px-3 text-left font-semibold text-admin-text-muted">
                    Poste
                  </th>
                  <th scope="col" className="px-3 text-right font-semibold text-admin-text-muted">
                    Montant (XOF)
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="h-10 border-b border-admin-border">
                  <td className="px-3">Plafond autorise</td>
                  <td className="px-3">
                    <AmountCell
                      value={detail.ceilingLimitXofUnits}
                      currency={CURRENCY.XOF}
                    />
                  </td>
                </tr>
                <tr className="h-10">
                  <td className="px-3">Consomme sur la fenetre</td>
                  <td className="px-3">
                    <AmountCell value={detail.ceilingUsedXofUnits} currency={CURRENCY.XOF} />
                  </td>
                </tr>
              </tbody>
            </table>
          </Card>

          <Card title="Decisions precedentes">
            {detail.previousDecisions.length === 0 ? (
              <p className="text-sm text-admin-text-muted">Aucune decision anterieure.</p>
            ) : (
              <ul className="divide-y divide-admin-border">
                {detail.previousDecisions.map((decision) => (
                  <li key={decision.id} className="flex flex-col gap-0.5 py-2">
                    <div className="flex items-center gap-2">
                      <Badge
                        label={decision.decision}
                        tone={decision.decision === 'REJECTED' ? 'error' : 'success'}
                      />
                      <span className="font-mono text-sm text-admin-text-muted">
                        {decision.actorEmail} · {formatDateTimeUtc(decision.decidedAt)}
                      </span>
                    </div>
                    <p className="text-sm text-admin-text">{decision.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <KycDecisionPanel
          userId={detail.userId}
          currentTier={detail.currentTier}
          requestedTier={detail.requestedTier}
          documents={detail.documents}
        />
      </div>
    </>
  );
}
