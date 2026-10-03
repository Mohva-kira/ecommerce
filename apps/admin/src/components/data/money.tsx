import type { Currency } from '@corridor/shared';
import type { ReactNode } from 'react';
import { toAmount, toSignedAmount } from '@/api/parse';
import { formatAmountDigits, formatSignedMoney } from '@/lib/format';
import { cx } from '@/components/ui/primitives';

/**
 * Amount and identifier cells.
 *
 * ui-context.md, "Montants": right-aligned, monospace, with the currency in the
 * COLUMN HEADER rather than repeated on every row. Repeating the symbol 500 times
 * costs horizontal space and breaks the digit alignment that makes a column
 * scannable — which is the only reason to use a monospace face here.
 *
 * Every component takes the wire string and parses it to BigInt at the boundary.
 * No amount is ever a `number` on the way to the screen.
 */

export function AmountCell({
  value,
  currency,
  className,
}: {
  /** A minor-units decimal string from the API. */
  readonly value: string;
  readonly currency: Currency;
  readonly className?: string;
}): ReactNode {
  const amount = toAmount(value);
  return (
    <span className={cx('block text-right font-mono tabular-nums text-admin-text', className)}>
      {formatAmountDigits(amount, currency)}
    </span>
  );
}

/** A signed net position: the sign is explicit, never inferred from its absence. */
export function SignedAmountCell({
  value,
  currency,
  className,
}: {
  readonly value: string;
  readonly currency: Currency;
  readonly className?: string;
}): ReactNode {
  const amount = toSignedAmount(value);
  const tone =
    amount === 0n ? 'text-admin-text-muted' : amount < 0n ? 'text-state-error' : 'text-admin-text';
  return (
    <span className={cx('block text-right font-mono tabular-nums', tone, className)}>
      {formatSignedMoney(amount, currency)}
    </span>
  );
}

/**
 * One side of a double entry.
 *
 * Debits and credits are two separate columns (ui-context.md). A single signed
 * column would force the reader to remember the sign convention of each account
 * type, and a trial balance would stop being checkable by eye — which defeats the
 * point of showing it.
 */
export function DebitCreditCell({
  value,
  currency,
}: {
  readonly value: string;
  readonly currency: Currency;
}): ReactNode {
  const amount = toAmount(value);
  if (amount === 0n) {
    return <span className="block text-right font-mono text-admin-text-muted">—</span>;
  }
  return (
    <span className="block text-right font-mono tabular-nums text-admin-text">
      {formatAmountDigits(amount, currency)}
    </span>
  );
}

/**
 * A technical identifier: UUIDv7, idempotency key, operator reference,
 * PaymentIntent id. Monospace is mandatory for these (ui-context.md). The full
 * value stays in the `title` and in the DOM for copy/paste even when truncated.
 */
export function MonoId({
  value,
  truncate = false,
  className,
}: {
  readonly value: string | null;
  readonly truncate?: boolean;
  readonly className?: string;
}): ReactNode {
  if (value === null || value.length === 0) {
    return <span className="font-mono text-admin-text-muted">—</span>;
  }
  return (
    <span
      title={value}
      className={cx(
        'font-mono text-admin-text',
        truncate ? 'block max-w-[14rem] truncate' : undefined,
        className,
      )}
    >
      {value}
    </span>
  );
}

/** A column header that carries the currency, so the rows do not have to. */
export function AmountHeader({
  label,
  currency,
}: {
  readonly label: string;
  readonly currency: Currency;
}): ReactNode {
  return (
    <span className="block text-right">
      {label}{' '}
      <span className="font-mono text-admin-text-muted">
        ({currency === 'EUR' ? 'EUR' : 'XOF'})
      </span>
    </span>
  );
}
