import { useMutation } from '@tanstack/react-query';
import { Eye, FileWarning } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiClientError } from '@/api/client';
import { kycApi } from '@/api/endpoints';
import type { KycDocumentSummary, KycDocumentViewUrl } from '@/api/types/admin-api.types';
import { Badge } from '@/components/data/status-badge';
import { Button, Card, ErrorState } from '@/components/ui/primitives';
import { formatDateTimeUtc } from '@/lib/format';

/**
 * The KYC document viewer.
 *
 * The rule that shapes this component: a presigned URL is fetched ON DEMAND, one
 * per view, and never prefetched or cached.
 *
 * project-overview.md: "Consultation des pieces d'identite via URL presignee de
 * courte duree (chaque consultation etant auditee)". The server writes an
 * `AuditLog` row for every URL it mints. So if the UI prefetched the documents of
 * a row on hover, or kept a URL around in a React Query cache and re-rendered it
 * later, the audit trail would claim a human looked at an identity document when
 * nobody did — and, the other way round, a second real viewing would leave no
 * trace. That makes the audit log useless precisely where it matters most.
 *
 * Hence: a mutation (never a query, which would be cached and refetched), no
 * `staleTime`, and the URL is dropped from state as soon as the panel closes or
 * the operator moves to another document.
 */
export function DocumentViewer({
  documents,
}: {
  readonly documents: readonly KycDocumentSummary[];
}): ReactNode {
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [view, setView] = useState<KycDocumentViewUrl | null>(null);

  const requestUrl = useMutation({
    mutationFn: (documentId: string) => kycApi.documentViewUrl(documentId),
    onSuccess: (result) => {
      setView(result);
    },
  });

  // A presigned URL expires. Holding a dead one on screen looks like a broken
  // viewer; dropping it makes the operator request a fresh one, which is also the
  // audited action we want.
  useEffect(() => {
    if (view === null) return;
    const msUntilExpiry = new Date(view.expiresAt).getTime() - Date.now();
    if (!Number.isFinite(msUntilExpiry)) return;
    const timer = window.setTimeout(
      () => {
        setView(null);
      },
      Math.max(0, msUntilExpiry),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [view]);

  const openDocument = (documentId: string): void => {
    setActiveDocumentId(documentId);
    // Always a fresh URL, even for a document already viewed in this session.
    setView(null);
    requestUrl.mutate(documentId);
  };

  if (documents.length === 0) {
    return (
      <Card title="Pieces justificatives">
        <p className="text-sm text-admin-text-muted">Aucune piece transmise.</p>
      </Card>
    );
  }

  return (
    <Card title="Pieces justificatives" bodyClassName="flex flex-col gap-3">
      <p className="flex items-start gap-2 text-sm text-admin-text-muted">
        <FileWarning className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
        Chaque ouverture emet une URL presignee de courte duree et ecrit une ligne au registre
        d&rsquo;audit a votre nom. Les URL ne sont ni prechargees ni mises en cache.
      </p>

      <ul className="divide-y divide-admin-border">
        {documents.map((document) => (
          <li key={document.documentId} className="flex h-10 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-mono text-sm text-admin-text">{document.docType}</span>
              <Badge label={document.reviewStatus} />
              <span className="truncate text-sm text-admin-text-muted">
                {document.mimeType} · {String(Math.round(document.sizeBytes / 1024))} Ko ·{' '}
                {formatDateTimeUtc(document.uploadedAt)}
              </span>
            </div>
            <Button
              variant="secondary"
              icon={<Eye className="h-4 w-4" aria-hidden="true" />}
              isLoading={requestUrl.isPending && activeDocumentId === document.documentId}
              onClick={() => {
                openDocument(document.documentId);
              }}
            >
              Consulter
            </Button>
          </li>
        ))}
      </ul>

      {requestUrl.isError ? (
        <ErrorState
          message={
            requestUrl.error instanceof ApiClientError
              ? requestUrl.error.message
              : "Impossible d'obtenir l'URL de consultation."
          }
        />
      ) : null}

      {view !== null ? (
        <div className="rounded-md border border-admin-border">
          <div className="flex h-10 items-center justify-between border-b border-admin-border bg-admin-surface-muted px-3">
            <span className="font-mono text-sm text-admin-text">{view.documentId}</span>
            <span className="text-sm text-admin-text-muted">
              URL valide jusqu&rsquo;a {formatDateTimeUtc(view.expiresAt)} · audit{' '}
              <span className="font-mono">{view.auditLogId}</span>
            </span>
          </div>
          {view.mimeType.startsWith('image/') ? (
            <img
              src={view.url}
              alt="Piece justificative"
              className="max-h-[32rem] w-full bg-admin-surface-muted object-contain"
            />
          ) : (
            <iframe
              src={view.url}
              title="Piece justificative"
              className="h-[32rem] w-full bg-admin-surface-muted"
            />
          )}
        </div>
      ) : null}
    </Card>
  );
}
