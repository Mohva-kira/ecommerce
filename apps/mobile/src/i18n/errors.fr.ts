/**
 * Every `ERROR_CODE` mapped to a user-facing French message.
 *
 * The record is exhaustive by type (`Record<ErrorCode, string>`), so adding a code to
 * `@corridor/shared` without a message here is a compile error rather than a screen
 * showing a raw enum name.
 *
 * Two editorial rules the specs impose:
 *  - COMPLIANCE_REJECTED stays deliberately vague. Telling a user they matched a
 *    sanctions list is tipping off; `@corridor/shared` already notes this.
 *  - Nothing in the indeterminate family reads as a failure. See `statusCopy` below.
 */
import { ERROR_CODE, TX_STATUS } from '@corridor/shared';
import type { ErrorCode, TxStatus } from '@corridor/shared';

export const ERROR_MESSAGE_FR: Readonly<Record<ErrorCode, string>> = {
  [ERROR_CODE.VALIDATION_FAILED]: 'Certaines informations sont invalides. Verifiez votre saisie.',
  [ERROR_CODE.UNAUTHENTICATED]: 'Votre session a expire. Reconnectez-vous.',
  [ERROR_CODE.FORBIDDEN]: "Vous n'avez pas acces a cette operation.",
  [ERROR_CODE.NOT_FOUND]: 'Element introuvable.',
  [ERROR_CODE.RATE_LIMITED]: 'Trop de tentatives. Patientez un instant avant de recommencer.',
  [ERROR_CODE.INTERNAL_ERROR]: "Une erreur technique est survenue. Aucun montant n'a ete debite.",
  [ERROR_CODE.SERVICE_TEMPORARILY_UNAVAILABLE]:
    'Service momentanement indisponible. Reessayez dans quelques instants.',

  [ERROR_CODE.IDEMPOTENCY_KEY_REQUIRED]: 'Requete incomplete. Relancez le transfert.',
  [ERROR_CODE.INVALID_IDEMPOTENCY_KEY]: 'Requete invalide. Relancez le transfert.',
  [ERROR_CODE.IDEMPOTENCY_KEY_REUSE]:
    'Ce transfert a deja ete enregistre avec un montant different. Recommencez depuis le debut.',
  [ERROR_CODE.IDEMPOTENT_REQUEST_IN_PROGRESS]:
    'Votre transfert est deja en cours de traitement. Nous suivons son avancement.',

  [ERROR_CODE.OTP_INVALID]: 'Code incorrect. Verifiez les chiffres recus par SMS.',
  [ERROR_CODE.OTP_EXPIRED]: 'Ce code a expire. Demandez-en un nouveau.',
  [ERROR_CODE.OTP_MAX_ATTEMPTS]: 'Trop de tentatives. Demandez un nouveau code.',
  [ERROR_CODE.TOKEN_EXPIRED]: 'Votre session a expire. Reconnectez-vous.',
  [ERROR_CODE.TOKEN_REVOKED]: 'Votre session a ete fermee. Reconnectez-vous.',
  [ERROR_CODE.PIN_INVALID]: 'Code PIN incorrect.',
  [ERROR_CODE.PIN_LOCKED]: 'Code PIN bloque apres plusieurs erreurs. Contactez le support.',
  [ERROR_CODE.STEP_UP_REQUIRED]: 'Autorisation requise : validez par biometrie ou code PIN.',
  [ERROR_CODE.STEP_UP_INVALID]: 'Autorisation refusee. Recommencez la validation.',
  [ERROR_CODE.TOTP_REQUIRED]: 'Verification supplementaire requise.',
  [ERROR_CODE.TOTP_INVALID]: 'Code de verification invalide.',

  [ERROR_CODE.CEILING_EXCEEDED]:
    'Ce transfert depasse votre plafond mensuel. Completez votre verification d’identite pour le relever.',
  [ERROR_CODE.KYC_TIER_INSUFFICIENT]:
    'Votre niveau de verification ne permet pas ce montant. Completez votre dossier.',
  [ERROR_CODE.KYC_PENDING_REVIEW]:
    'Votre dossier est en cours de verification. Vous serez notifie des validation.',
  [ERROR_CODE.COMPLIANCE_REJECTED]:
    "Ce transfert ne peut pas etre traite. Contactez le support pour plus d'informations.",
  [ERROR_CODE.COMPLIANCE_UNDER_REVIEW]:
    'Ce transfert fait l’objet d’une verification. Nous revenons vers vous rapidement.',
  [ERROR_CODE.USER_SUSPENDED]: 'Votre compte est suspendu. Contactez le support.',
  [ERROR_CODE.BENEFICIARY_BLOCKED]: 'Ce beneficiaire ne peut pas recevoir de transfert.',

  [ERROR_CODE.QUOTE_EXPIRED]: 'Le devis a expire. Nous recalculons le montant.',
  [ERROR_CODE.QUOTE_ALREADY_CONSUMED]: 'Ce devis a deja ete utilise. Recommencez le transfert.',
  [ERROR_CODE.QUOTE_MISMATCH]: 'Le montant a change. Verifiez le recapitulatif a nouveau.',
  [ERROR_CODE.CORRIDOR_NOT_SUPPORTED]:
    "Cette destination n'est pas encore disponible. Nous couvrons la Cote d’Ivoire et le Senegal.",
  [ERROR_CODE.AMOUNT_BELOW_MINIMUM]: 'Montant trop faible pour un transfert.',
  [ERROR_CODE.AMOUNT_ABOVE_MAXIMUM]: 'Montant superieur au maximum autorise par transfert.',
  [ERROR_CODE.INVALID_MSISDN]: 'Ce numero mobile est invalide pour le pays choisi.',

  [ERROR_CODE.INVALID_STATE_TRANSITION]: 'Le transfert a change d’etat. Nous actualisons.',
  [ERROR_CODE.TRANSACTION_ALREADY_FINAL]: 'Ce transfert est deja termine.',
  [ERROR_CODE.PAYIN_DECLINED]:
    'Votre banque a refuse le paiement. Aucun montant n’a ete debite.',
  [ERROR_CODE.PAYIN_AUTH_EXPIRED]: 'L’autorisation bancaire a expire. Relancez le transfert.',
  [ERROR_CODE.PAYOUT_REJECTED_BY_OPERATOR]:
    'L’operateur a refuse le versement. Votre paiement est annule, aucun montant ne reste debite.',
  [ERROR_CODE.INSUFFICIENT_FLOAT]:
    'Service momentanement indisponible pour ce montant. Reessayez dans quelques minutes.',
  [ERROR_CODE.PROVIDER_UNAVAILABLE]:
    'Le partenaire de paiement est momentanement injoignable. Reessayez dans quelques instants.',

  [ERROR_CODE.LEDGER_IMMUTABLE]: 'Operation impossible.',
  [ERROR_CODE.LEDGER_UNBALANCED]: 'Operation impossible.',
  [ERROR_CODE.DUAL_CONTROL_REQUIRED]: 'Operation impossible.',
  [ERROR_CODE.WEBHOOK_SIGNATURE_INVALID]: 'Operation impossible.',
};

export type StatusTone = 'pending' | 'success' | 'error' | 'indeterminate';

export interface StatusCopy {
  readonly label: string;
  readonly description: string;
  readonly tone: StatusTone;
}

/**
 * Status copy for the user.
 *
 * `PAYOUT_UNKNOWN` and `RECONCILIATION_REQUIRED` are tone `indeterminate`, never
 * `error`: the money may well have arrived. `@corridor/shared` is explicit that
 * folding an indeterminate disbursement into a rejection is how funds get lost, and
 * telling the user "echec" when their relative has in fact been credited is the
 * user-facing version of the same mistake. `CAPTURE_FAILED` is also indeterminate from
 * the sender's side: the beneficiary was credited, the treasury problem is ours.
 */
export const STATUS_COPY_FR: Readonly<Record<TxStatus, StatusCopy>> = {
  [TX_STATUS.DRAFT]: {
    label: 'Preparation',
    description: 'Nous preparons votre transfert.',
    tone: 'pending',
  },
  [TX_STATUS.COMPLIANCE_PENDING]: {
    label: 'Verification',
    description: 'Verification de conformite en cours.',
    tone: 'pending',
  },
  [TX_STATUS.COMPLIANCE_REJECTED]: {
    label: 'Refuse',
    description: 'Ce transfert ne peut pas etre traite. Aucun montant n’a ete debite.',
    tone: 'error',
  },
  [TX_STATUS.AWAITING_PAYIN_AUTH]: {
    label: 'Paiement',
    description: 'Validez le paiement aupres de votre banque.',
    tone: 'pending',
  },
  [TX_STATUS.PAYIN_RESERVED]: {
    label: 'Fonds reserves',
    description: 'Paiement autorise. Envoi du versement en cours.',
    tone: 'pending',
  },
  [TX_STATUS.PAYIN_FAILED]: {
    label: 'Paiement refuse',
    description: 'Votre banque a refuse le paiement. Aucun montant n’a ete debite.',
    tone: 'error',
  },
  [TX_STATUS.PAYOUT_QUEUED]: {
    label: 'Envoi en cours',
    description: 'Versement transmis a l’operateur.',
    tone: 'pending',
  },
  [TX_STATUS.PAYOUT_DISPATCHED]: {
    label: 'Envoi en cours',
    description: 'L’operateur traite le versement.',
    tone: 'pending',
  },
  [TX_STATUS.PAYOUT_CONFIRMED]: {
    label: 'Versement confirme',
    description: 'Le wallet du beneficiaire est credite.',
    tone: 'success',
  },
  [TX_STATUS.PAYIN_CAPTURING]: {
    label: 'Finalisation',
    description: 'Finalisation du paiement.',
    tone: 'pending',
  },
  [TX_STATUS.COMPLETED]: {
    label: 'Transfere',
    description: 'Le beneficiaire a recu les fonds.',
    tone: 'success',
  },
  [TX_STATUS.PAYOUT_REJECTED]: {
    label: 'Versement refuse',
    description:
      'L’operateur a refuse le versement. Votre paiement est annule, rien ne reste debite.',
    tone: 'error',
  },
  [TX_STATUS.PAYIN_VOIDING]: {
    label: 'Annulation',
    description: 'Annulation de l’autorisation bancaire en cours.',
    tone: 'pending',
  },
  [TX_STATUS.REVERSED]: {
    label: 'Annule',
    description: 'Transfert annule. Aucun montant n’a ete debite.',
    tone: 'error',
  },
  [TX_STATUS.REFUND_PENDING]: {
    label: 'Remboursement',
    description: 'Remboursement en cours sur votre moyen de paiement.',
    tone: 'pending',
  },
  [TX_STATUS.REFUNDED]: {
    label: 'Rembourse',
    description: 'Vous avez ete rembourse, frais inclus.',
    tone: 'error',
  },
  // Deliberately NOT an error for the user: the disbursement outcome is unknown, so
  // the money may have arrived. Never auto-voided server-side either.
  [TX_STATUS.PAYOUT_UNKNOWN]: {
    label: 'En cours de verification',
    description:
      'Nous confirmons le versement aupres de l’operateur. Les fonds ont peut-etre deja ete credites : ne renvoyez pas le transfert.',
    tone: 'indeterminate',
  },
  [TX_STATUS.RECONCILIATION_REQUIRED]: {
    label: 'En cours de verification',
    description:
      'Verification manuelle en cours avec l’operateur. Nous vous notifions des que le statut est etabli.',
    tone: 'indeterminate',
  },
  [TX_STATUS.EXPIRED]: {
    label: 'Expire',
    description: 'L’autorisation bancaire a expire. Aucun montant n’a ete debite.',
    tone: 'error',
  },
  [TX_STATUS.CAPTURE_FAILED]: {
    label: 'En cours de verification',
    description:
      'Le beneficiaire a ete credite. Une verification comptable est en cours de notre cote.',
    tone: 'indeterminate',
  },
};

/** Falls back to a generic message rather than leaking an enum name to a screen. */
export function messageForCode(code: ErrorCode | undefined): string {
  if (code === undefined) return ERROR_MESSAGE_FR[ERROR_CODE.INTERNAL_ERROR];
  return ERROR_MESSAGE_FR[code];
}
