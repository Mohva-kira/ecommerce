import { AlertTriangle, Inbox, Loader2 } from 'lucide-react';
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

/**
 * The back-office primitives.
 *
 * Density and radius come from context/ui-context.md, "Conventions Admin":
 * `text-sm`, `px-3`, `rounded-md` (6px). The mobile `rounded-2xl` / `rounded-3xl`
 * and every translucent surface are deliberately absent — a blurred panel behind
 * a 500-row table is unreadable, which is the whole reason the admin theme exists
 * separately.
 *
 * Colours are Tailwind tokens only. No raw hex reaches JSX (enforced by a lint
 * rule in `.eslintrc.cjs`).
 */

export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0).join(' ');
}

/* --- Button ---------------------------------------------------------------- */

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BUTTON_VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'bg-accent-primary text-admin-surface hover:opacity-90 border border-accent-primary',
  secondary:
    'bg-admin-surface text-admin-text border border-admin-border hover:bg-admin-surface-muted',
  danger: 'bg-state-error text-admin-surface hover:opacity-90 border border-state-error',
  ghost: 'bg-transparent text-admin-text-muted hover:bg-admin-surface-muted border border-transparent',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly isLoading?: boolean;
  readonly icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', isLoading = false, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={rest.type ?? 'button'}
      disabled={disabled === true || isLoading}
      className={cx(
        'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-opacity',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-primary',
        'disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
});

/* --- Card ----------------------------------------------------------------- */

export function Card({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  readonly title?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
  readonly bodyClassName?: string;
}): ReactNode {
  return (
    <section
      className={cx('rounded-md border border-admin-border bg-admin-surface', className)}
    >
      {title !== undefined ? (
        <header className="flex h-10 items-center justify-between gap-3 border-b border-admin-border bg-admin-surface-muted px-3">
          <h2 className="text-sm font-semibold text-admin-text">{title}</h2>
          {actions !== undefined ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cx('p-3', bodyClassName)}>{children}</div>
    </section>
  );
}

/* --- Form fields ---------------------------------------------------------- */

export function Field({
  label,
  htmlFor,
  error,
  hint,
  required = false,
  children,
}: {
  readonly label: string;
  readonly htmlFor: string;
  readonly error?: string | undefined;
  readonly hint?: string | undefined;
  readonly required?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-sm font-medium text-admin-text">
        {label}
        {required ? <span className="ml-1 text-state-error">*</span> : null}
      </label>
      {children}
      {hint !== undefined && error === undefined ? (
        <p className="text-sm text-admin-text-muted">{hint}</p>
      ) : null}
      {error !== undefined ? (
        <p role="alert" className="text-sm text-state-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const CONTROL_CLASS =
  'h-8 w-full rounded-md border border-admin-border bg-admin-surface px-3 text-sm text-admin-text placeholder:text-admin-text-muted focus:border-accent-primary focus:outline-none disabled:bg-admin-surface-muted';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Technical identifiers and amounts are monospace (ui-context.md). */
  readonly mono?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { mono = false, className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cx(CONTROL_CLASS, mono ? 'font-mono' : undefined, className)}
      {...rest}
    />
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...rest }, ref) {
    return (
      <select ref={ref} className={cx(CONTROL_CLASS, className)} {...rest}>
        {children}
      </select>
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        rows={rest.rows ?? 3}
        className={cx(
          'w-full rounded-md border border-admin-border bg-admin-surface px-3 py-2 text-sm text-admin-text placeholder:text-admin-text-muted focus:border-accent-primary focus:outline-none',
          className,
        )}
        {...rest}
      />
    );
  },
);

/* --- States --------------------------------------------------------------- */

export function Spinner({ label = 'Chargement…' }: { readonly label?: string }): ReactNode {
  return (
    <div className="flex items-center gap-2 p-3 text-sm text-admin-text-muted">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ message }: { readonly message: string }): ReactNode {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-admin-text-muted">
      <Inbox className="h-4 w-4" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry?: () => void;
}): ReactNode {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-md border border-state-error bg-admin-surface p-3 text-sm"
    >
      <span className="flex items-center gap-2 text-state-error">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        {message}
      </span>
      {onRetry !== undefined ? (
        <Button variant="secondary" onClick={onRetry}>
          Reessayer
        </Button>
      ) : null}
    </div>
  );
}

/* --- Page scaffolding ----------------------------------------------------- */

export function PageHeader({
  title,
  description,
  actions,
}: {
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
}): ReactNode {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-base font-semibold text-admin-text">{title}</h1>
        {description !== undefined ? (
          <p className="mt-0.5 max-w-3xl text-sm text-admin-text-muted">{description}</p>
        ) : null}
      </div>
      {actions !== undefined ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** A label/value pair for a detail panel. Values that are identifiers go monospace. */
export function DescriptionItem({
  label,
  value,
  mono = false,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly mono?: boolean;
}): ReactNode {
  return (
    <div className="flex flex-col gap-0.5 py-1">
      <dt className="text-sm text-admin-text-muted">{label}</dt>
      <dd className={cx('text-sm text-admin-text', mono ? 'font-mono' : undefined)}>{value}</dd>
    </div>
  );
}

/** A compact statistic tile for the ops and treasury dashboards. */
export function StatTile({
  label,
  value,
  tone = 'neutral',
  hint,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly tone?: 'neutral' | 'success' | 'warning' | 'error';
  readonly hint?: string;
}): ReactNode {
  const toneClass =
    tone === 'success'
      ? 'text-state-success'
      : tone === 'warning'
        ? 'text-state-warning'
        : tone === 'error'
          ? 'text-state-error'
          : 'text-admin-text';
  return (
    <div className="rounded-md border border-admin-border bg-admin-surface p-3">
      <p className="text-sm text-admin-text-muted">{label}</p>
      <p className={cx('mt-1 font-mono text-lg font-semibold tabular-nums', toneClass)}>{value}</p>
      {hint !== undefined ? <p className="mt-1 text-sm text-admin-text-muted">{hint}</p> : null}
    </div>
  );
}
