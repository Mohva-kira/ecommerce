import { zodResolver } from '@hookform/resolvers/zod';
import { ShieldCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useMemo, type ReactNode } from 'react';
import { z } from 'zod';
import { Button, Field, Input, Textarea } from './primitives';
import { Modal } from './modal';

/**
 * Dual control.
 *
 * ui-context.md: "tout remboursement et tout ajustement de grand livre passe par
 * une modale de confirmation exigeant une justification saisie". architecture.md
 * adds that both require two distinct approvers server-side.
 *
 * So this modal does two things that a plain `confirm()` cannot:
 *
 *  - it demands a written justification of real length, which is what ends up in
 *    `AuditLog` and is the only thing a regulator can read six months later. A
 *    15-character floor is not bureaucracy: "ok" is not a justification;
 *  - when a confirmation phrase is required, the operator must retype it. That
 *    turns a reflex click on the wrong row into a deliberate act, and the phrase
 *    is the transaction reference or the amount, so retyping it re-reads it.
 *
 * The modal does not grant the second approval — the server does, and returns
 * `pendingApprovalId` when it is still waiting for it.
 */

export const MIN_JUSTIFICATION_LENGTH = 15;

export interface DualControlModalProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly confirmLabel: string;
  /** What exactly is about to happen, in figures. Shown above the justification. */
  readonly summary: ReactNode;
  /** When set, the operator must retype this string verbatim. */
  readonly confirmationPhrase?: string | undefined;
  readonly isPending: boolean;
  readonly errorMessage?: string | undefined;
  readonly onClose: () => void;
  onConfirm(justification: string): void;
}

export function DualControlModal({
  isOpen,
  title,
  confirmLabel,
  summary,
  confirmationPhrase,
  isPending,
  errorMessage,
  onClose,
  onConfirm,
}: DualControlModalProps): ReactNode {
  // One stable shape whatever the options, so the form values never change type
  // between renders: the phrase field always exists and is validated
  // conditionally. A schema that changes shape would make `register` untypable.
  const schema = useMemo(
    () =>
      z
        .object({
          justification: z
            .string()
            .trim()
            .min(
              MIN_JUSTIFICATION_LENGTH,
              `Justification requise (${String(MIN_JUSTIFICATION_LENGTH)} caracteres minimum) : elle est conservee au journal d'audit.`,
            )
            .max(2_000),
          phrase: z.string(),
        })
        .superRefine((values, ctx) => {
          if (confirmationPhrase === undefined) return;
          if (values.phrase.trim() !== confirmationPhrase) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['phrase'],
              message: `Saisissez exactement « ${confirmationPhrase} ».`,
            });
          }
        }),
    [confirmationPhrase],
  );

  type FormValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { justification: '', phrase: '' },
  });

  const submit = handleSubmit((values) => {
    onConfirm(values.justification.trim());
  });

  const close = (): void => {
    reset();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      title={title}
      onClose={close}
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={isPending}>
            Annuler
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              void submit();
            }}
            isLoading={isPending}
            icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-3"
      >
        <div className="rounded-md border border-admin-border bg-admin-surface-muted p-3 text-sm text-admin-text">
          {summary}
        </div>

        <p className="flex items-start gap-2 text-sm text-state-warning">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Double controle : cette operation exige un second approbateur distinct cote serveur et
            est journalisee au registre d&rsquo;audit avec votre identite.
          </span>
        </p>

        <Field
          label="Justification"
          htmlFor="dual-control-justification"
          required
          error={errors.justification?.message}
          hint={`Conservee au journal d'audit. ${String(MIN_JUSTIFICATION_LENGTH)} caracteres minimum.`}
        >
          <Textarea
            id="dual-control-justification"
            rows={4}
            placeholder="Motif de l'operation, reference du ticket, decision prise"
            {...register('justification')}
          />
        </Field>

        {confirmationPhrase !== undefined ? (
          <Field
            label={`Confirmez en saisissant « ${confirmationPhrase} »`}
            htmlFor="dual-control-phrase"
            required
            error={errors.phrase?.message}
          >
            <Input id="dual-control-phrase" mono autoComplete="off" {...register('phrase')} />
          </Field>
        ) : null}

        {errorMessage !== undefined ? (
          <p role="alert" className="text-sm text-state-error">
            {errorMessage}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
