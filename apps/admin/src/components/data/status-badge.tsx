import { TX_STATUS, type TxStatus } from '@corridor/shared';
import type { ReactNode } from 'react';
import { cx } from '@/components/ui/primitives';

/**
 * A badge per FSM state.
 *
 * The one rule in here that matters more than the colours themselves
 * (ui-context.md, "Statuts"):
 *
 *   PAYOUT_UNKNOWN, RECONCILIATION_REQUIRED and CAPTURE_FAILED are rendered with
 *   `state-warning`, NOT `state-error`.
 *
 * They are not failures. They are indeterminate situations awaiting a human
 * decision. Colouring them red trains an operator to read them as "already
 * failed, nothing to do" and dismiss them — and an unresolved PAYOUT_UNKNOWN is
 * exactly the case where money leaves and never comes back. The colour is part of
 * the control, not decoration.
 */

type Tone = 'neutral' | 'progress' | 'success' | 'error' | 'warning';

const TONE_CLASS: Readonly<Record<Tone, string>> = {
  neutral: 'border-admin-border bg-admin-surface-muted text-admin-text-muted',
  progress: 'border-admin-border bg-admin-surface-muted text-admin-text',
  success: 'border-state-success bg-admin-surface text-state-success',
  error: 'border-state-error bg-admin-surface text-state-error',
  warning: 'border-state-warning bg-admin-surface text-state-warning',
};

export const TX_STATUS_TONE: Readonly<Record<TxStatus, Tone>> = {
  [TX_STATUS.DRAFT]: 'neutral',
  [TX_STATUS.COMPLIANCE_PENDING]: 'progress',
  [TX_STATUS.COMPLIANCE_REJECTED]: 'error',
  [TX_STATUS.AWAITING_PAYIN_AUTH]: 'progress',
  [TX_STATUS.PAYIN_RESERVED]: 'progress',
  [TX_STATUS.PAYIN_FAILED]: 'error',
  [TX_STATUS.PAYOUT_QUEUED]: 'progress',
  [TX_STATUS.PAYOUT_DISPATCHED]: 'progress',
  [TX_STATUS.PAYOUT_CONFIRMED]: 'progress',
  [TX_STATUS.PAYIN_CAPTURING]: 'progress',
  [TX_STATUS.COMPLETED]: 'success',
  [TX_STATUS.PAYOUT_REJECTED]: 'error',
  [TX_STATUS.PAYIN_VOIDING]: 'progress',
  [TX_STATUS.REVERSED]: 'neutral',
  [TX_STATUS.REFUND_PENDING]: 'progress',
  [TX_STATUS.REFUNDED]: 'neutral',
  // --- The three indeterminate states. Warning, never error. ---
  [TX_STATUS.PAYOUT_UNKNOWN]: 'warning',
  [TX_STATUS.RECONCILIATION_REQUIRED]: 'warning',
  [TX_STATUS.CAPTURE_FAILED]: 'warning',
  [TX_STATUS.EXPIRED]: 'neutral',
};

/** States that need a human decision rather than a retry. */
export const INDETERMINATE_STATUSES: readonly TxStatus[] = [
  TX_STATUS.PAYOUT_UNKNOWN,
  TX_STATUS.RECONCILIATION_REQUIRED,
  TX_STATUS.CAPTURE_FAILED,
];

export function isIndeterminate(status: TxStatus): boolean {
  return INDETERMINATE_STATUSES.includes(status);
}

const STATUS_TITLE: Readonly<Record<TxStatus, string>> = {
  [TX_STATUS.DRAFT]: 'Transaction creee, cle d’idempotence reservee.',
  [TX_STATUS.COMPLIANCE_PENDING]: 'Screening et evaluation du plafond en cours.',
  [TX_STATUS.COMPLIANCE_REJECTED]: 'Rejet de conformite. Etat terminal.',
  [TX_STATUS.AWAITING_PAYIN_AUTH]: 'PaymentIntent cree, 3D Secure en attente du client.',
  [TX_STATUS.PAYIN_RESERVED]: 'Fonds autorises, non captures. Phase 1 du 2PC terminee.',
  [TX_STATUS.PAYIN_FAILED]: 'Autorisation refusee ou 3DS abandonne. Etat terminal.',
  [TX_STATUS.PAYOUT_QUEUED]: 'Ordre de decaissement enfile.',
  [TX_STATUS.PAYOUT_DISPATCHED]: 'Operateur a accepte l’ordre, reference connue.',
  [TX_STATUS.PAYOUT_CONFIRMED]: 'Wallet credite, confirme par l’operateur.',
  [TX_STATUS.PAYIN_CAPTURING]: 'Capture en cours.',
  [TX_STATUS.COMPLETED]: 'Capture et credit effectues. Etat terminal nominal.',
  [TX_STATUS.PAYOUT_REJECTED]: 'Refus deterministe de l’operateur.',
  [TX_STATUS.PAYIN_VOIDING]: 'Annulation de l’autorisation carte en cours.',
  [TX_STATUS.REVERSED]: 'Autorisation annulee, aucun debit. Etat terminal.',
  [TX_STATUS.REFUND_PENDING]: 'Remboursement emis, confirmation attendue.',
  [TX_STATUS.REFUNDED]: 'Remboursement confirme. Etat terminal.',
  [TX_STATUS.PAYOUT_UNKNOWN]:
    'Issue du decaissement indeterminee. N’annulez JAMAIS l’autorisation depuis cet etat : decision humaine requise.',
  [TX_STATUS.RECONCILIATION_REQUIRED]:
    'Polling epuise. Arbitrage de reconciliation requis : situation indeterminee, pas un echec.',
  [TX_STATUS.CAPTURE_FAILED]:
    'Decaissement confirme mais capture echouee : fonds sortis, non encaisses. Perte de tresorerie a traiter.',
  [TX_STATUS.EXPIRED]: 'Autorisation carte expiree avant capture. Etat terminal.',
};

export function StatusBadge({ status }: { readonly status: TxStatus }): ReactNode {
  return (
    <span
      title={STATUS_TITLE[status]}
      className={cx(
        'inline-flex h-5 items-center rounded-md border px-1.5 font-mono text-[11px] font-medium uppercase tracking-tight',
        TONE_CLASS[TX_STATUS_TONE[status]],
      )}
    >
      {status}
    </span>
  );
}

/** A generic badge for the non-FSM enums (KYC, screening, webhook, queue state). */
export function Badge({
  label,
  tone = 'neutral',
  title,
}: {
  readonly label: string;
  readonly tone?: Tone;
  readonly title?: string;
}): ReactNode {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex h-5 items-center rounded-md border px-1.5 text-[11px] font-medium uppercase tracking-tight',
        TONE_CLASS[tone],
      )}
    >
      {label}
    </span>
  );
}

export type BadgeTone = Tone;
