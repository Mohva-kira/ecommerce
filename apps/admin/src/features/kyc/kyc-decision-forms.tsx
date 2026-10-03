import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Layers, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { KYC_TIER, type KycTier } from '@corridor/shared';
import { ApiClientError } from '@/api/client';
import { kycApi } from '@/api/endpoints';
import { queryKeys } from '@/api/query-keys';
import type { KycDocumentSummary } from '@/api/types/admin-api.types';
import { Button, Card, Field, Select, Textarea } from '@/components/ui/primitives';

/**
 * The three KYC decisions, each with the validation the decision actually needs:
 *
 *  - APPROVE records which tier was granted plus a note;
 *  - REJECT requires a reason, because the user is told why and the reason is the
 *    only defensible record of the decision. An empty rejection is not auditable;
 *  - TIER CHANGE requires a written justification of real length. It raises a
 *    REGULATORY ceiling — the one control standing between an account and a much
 *    larger monthly volume — so "ok" is not an acceptable trace.
 *
 * Minimum lengths are enforced client-side for immediate feedback and server-side
 * for real; the client is not the authority on anything here.
 */

const MIN_REASON = 10;
const MIN_JUSTIFICATION = 20;

const approveSchema = z.object({
  grantedTier: z.enum([KYC_TIER.TIER_1, KYC_TIER.TIER_2]),
  note: z.string().trim().max(2_000),
});
type ApproveValues = z.infer<typeof approveSchema>;

const rejectSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(MIN_REASON, `Motif requis (${String(MIN_REASON)} caracteres minimum).`)
    .max(2_000),
});
type RejectValues = z.infer<typeof rejectSchema>;

const tierSchema = z.object({
  targetTier: z.enum([KYC_TIER.TIER_0, KYC_TIER.TIER_1, KYC_TIER.TIER_2]),
  justification: z
    .string()
    .trim()
    .min(
      MIN_JUSTIFICATION,
      `Justification requise (${String(MIN_JUSTIFICATION)} caracteres minimum) : un changement de palier modifie un plafond reglementaire.`,
    )
    .max(2_000),
});
type TierValues = z.infer<typeof tierSchema>;

export function KycDecisionPanel({
  userId,
  requestedTier,
  currentTier,
  documents,
}: {
  readonly userId: string;
  readonly requestedTier: KycTier;
  readonly currentTier: KycTier;
  readonly documents: readonly KycDocumentSummary[];
}): ReactNode {
  const queryClient = useQueryClient();
  const [rejectedDocumentIds, setRejectedDocumentIds] = useState<readonly string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const invalidate = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.kyc.all });
  };

  const approveForm = useForm<ApproveValues>({
    resolver: zodResolver(approveSchema),
    defaultValues: {
      grantedTier: requestedTier === KYC_TIER.TIER_0 ? KYC_TIER.TIER_1 : requestedTier,
      note: '',
    },
  });

  const rejectForm = useForm<RejectValues>({
    resolver: zodResolver(rejectSchema),
    defaultValues: { reason: '' },
  });

  const tierForm = useForm<TierValues>({
    resolver: zodResolver(tierSchema),
    defaultValues: { targetTier: requestedTier, justification: '' },
  });

  const approve = useMutation({
    mutationFn: (values: ApproveValues) =>
      kycApi.approve(userId, { grantedTier: values.grantedTier, note: values.note }),
    onSuccess: async (result) => {
      setFeedback(`Dossier approuve au palier ${result.tier}.`);
      approveForm.reset();
      await invalidate();
    },
  });

  const reject = useMutation({
    mutationFn: (values: RejectValues) =>
      kycApi.reject(userId, { reason: values.reason, rejectedDocumentIds }),
    onSuccess: async () => {
      setFeedback('Dossier rejete, motif enregistre.');
      rejectForm.reset();
      setRejectedDocumentIds([]);
      await invalidate();
    },
  });

  const changeTier = useMutation({
    mutationFn: (values: TierValues) =>
      kycApi.changeTier(userId, {
        targetTier: values.targetTier,
        justification: values.justification,
      }),
    onSuccess: async (result) => {
      setFeedback(`Palier porte a ${result.tier}.`);
      tierForm.reset();
      await invalidate();
    },
  });

  const errorOf = (error: unknown): string | null =>
    error instanceof ApiClientError ? error.message : error === null ? null : null;

  const toggleDocument = (documentId: string): void => {
    setRejectedDocumentIds((current) =>
      current.includes(documentId)
        ? current.filter((id) => id !== documentId)
        : [...current, documentId],
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {feedback !== null ? (
        <p
          role="status"
          className="rounded-md border border-state-success bg-admin-surface p-2 text-sm text-state-success"
        >
          {feedback}
        </p>
      ) : null}

      <Card title="Approuver le dossier">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void approveForm.handleSubmit((values) => {
              approve.mutate(values);
            })();
          }}
        >
          <Field
            label="Palier accorde"
            htmlFor="kyc-approve-tier"
            required
            error={approveForm.formState.errors.grantedTier?.message}
          >
            <Select id="kyc-approve-tier" {...approveForm.register('grantedTier')}>
              <option value={KYC_TIER.TIER_1}>{KYC_TIER.TIER_1}</option>
              <option value={KYC_TIER.TIER_2}>{KYC_TIER.TIER_2}</option>
            </Select>
          </Field>
          <Field
            label="Note"
            htmlFor="kyc-approve-note"
            error={approveForm.formState.errors.note?.message}
            hint="Facultative, conservee au registre d'audit."
          >
            <Textarea id="kyc-approve-note" {...approveForm.register('note')} />
          </Field>
          {approve.isError ? (
            <p role="alert" className="text-sm text-state-error">
              {errorOf(approve.error) ?? "Echec de l'approbation."}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            isLoading={approve.isPending}
            icon={<Check className="h-4 w-4" aria-hidden="true" />}
          >
            Approuver
          </Button>
        </form>
      </Card>

      <Card title="Rejeter le dossier">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void rejectForm.handleSubmit((values) => {
              reject.mutate(values);
            })();
          }}
        >
          <Field
            label="Motif de rejet"
            htmlFor="kyc-reject-reason"
            required
            error={rejectForm.formState.errors.reason?.message}
            hint="Transmis a l'utilisateur et conserve au registre d'audit."
          >
            <Textarea
              id="kyc-reject-reason"
              placeholder="Piece illisible, document expire, incoherence de nom…"
              {...rejectForm.register('reason')}
            />
          </Field>

          {documents.length > 0 ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-medium text-admin-text">
                Pieces concernees (facultatif)
              </legend>
              {documents.map((document) => (
                <label
                  key={document.documentId}
                  className="flex items-center gap-2 text-sm text-admin-text"
                >
                  <input
                    type="checkbox"
                    className="rounded-md border-admin-border"
                    checked={rejectedDocumentIds.includes(document.documentId)}
                    onChange={() => {
                      toggleDocument(document.documentId);
                    }}
                  />
                  <span className="font-mono">{document.docType}</span>
                  <span className="font-mono text-admin-text-muted">{document.documentId}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {reject.isError ? (
            <p role="alert" className="text-sm text-state-error">
              {errorOf(reject.error) ?? 'Echec du rejet.'}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="danger"
            isLoading={reject.isPending}
            icon={<X className="h-4 w-4" aria-hidden="true" />}
          >
            Rejeter
          </Button>
        </form>
      </Card>

      <Card title="Changer le palier">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void tierForm.handleSubmit((values) => {
              changeTier.mutate(values);
            })();
          }}
        >
          <p className="text-sm text-admin-text-muted">
            Palier courant : <span className="font-mono text-admin-text">{currentTier}</span>. Un
            relevement de palier modifie le plafond reglementaire BCEAO applicable : la
            justification est obligatoire.
          </p>
          <Field
            label="Palier cible"
            htmlFor="kyc-tier-target"
            required
            error={tierForm.formState.errors.targetTier?.message}
          >
            <Select id="kyc-tier-target" {...tierForm.register('targetTier')}>
              {Object.values(KYC_TIER).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Justification"
            htmlFor="kyc-tier-justification"
            required
            error={tierForm.formState.errors.justification?.message}
            hint={`${String(MIN_JUSTIFICATION)} caracteres minimum.`}
          >
            <Textarea id="kyc-tier-justification" rows={4} {...tierForm.register('justification')} />
          </Field>
          {changeTier.isError ? (
            <p role="alert" className="text-sm text-state-error">
              {errorOf(changeTier.error) ?? 'Echec du changement de palier.'}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="secondary"
            isLoading={changeTier.isPending}
            icon={<Layers className="h-4 w-4" aria-hidden="true" />}
          >
            Appliquer le palier
          </Button>
        </form>
      </Card>
    </div>
  );
}
