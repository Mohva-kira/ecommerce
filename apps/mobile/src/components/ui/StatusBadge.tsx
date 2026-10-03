/**
 * Transaction status badge. `rounded-full` per ui-context.md.
 *
 * The tone comes from `STATUS_COPY_FR`, which is where the rule lives that
 * `PAYOUT_UNKNOWN`, `RECONCILIATION_REQUIRED` and `CAPTURE_FAILED` render as
 * `indeterminate` (warning hue, "en cours de verification") and never as a failure.
 * Keeping the mapping in the copy module rather than here means the history list, the
 * receipt and the live transfer screen cannot disagree about what a status means.
 */
import { memo } from 'react';
import { Text, View } from 'react-native';
import { CheckCircle2, Clock, HelpCircle, XCircle } from 'lucide-react-native';
import type { TxStatus } from '@corridor/shared';
import { STATUS_COPY_FR } from '@/i18n/errors.fr';
import type { StatusTone } from '@/i18n/errors.fr';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';

export interface StatusBadgeProps {
  status: TxStatus;
  /** Also render the one-line description under the badge. */
  withDescription?: boolean;
  testID?: string;
}

const TONE_CONTAINER: Readonly<Record<StatusTone, string>> = {
  pending: 'border-border-glass bg-glass-surface',
  success: 'border-state-success bg-glass-surface',
  error: 'border-state-error bg-glass-surface',
  indeterminate: 'border-state-warning bg-glass-surface',
};

const TONE_TEXT: Readonly<Record<StatusTone, string>> = {
  pending: 'text-text-muted',
  success: 'text-state-success',
  error: 'text-state-error',
  indeterminate: 'text-state-warning',
};

const TONE_ICON_COLOR: Readonly<Record<StatusTone, string>> = {
  pending: colors.textMuted,
  success: colors.stateSuccess,
  error: colors.stateError,
  indeterminate: colors.stateWarning,
};

function ToneIcon({ tone }: { tone: StatusTone }): React.JSX.Element {
  const props = { size: ICON_SIZE.sm, strokeWidth: ICON_STROKE, color: TONE_ICON_COLOR[tone] };
  switch (tone) {
    case 'success':
      return <CheckCircle2 {...props} />;
    case 'error':
      return <XCircle {...props} />;
    case 'indeterminate':
      return <HelpCircle {...props} />;
    case 'pending':
      return <Clock {...props} />;
  }
}

function StatusBadgeComponent({
  status,
  withDescription = false,
  testID,
}: StatusBadgeProps): React.JSX.Element {
  const copy = STATUS_COPY_FR[status];

  return (
    <View testID={testID} className="self-start">
      <View
        className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${TONE_CONTAINER[copy.tone]}`}
      >
        <ToneIcon tone={copy.tone} />
        <Text className={`font-body-medium text-xs ${TONE_TEXT[copy.tone]}`}>{copy.label}</Text>
      </View>
      {withDescription ? (
        <Text className="mt-2 font-body text-xs leading-4 text-text-muted">{copy.description}</Text>
      ) : null}
    </View>
  );
}

export const StatusBadge = memo(StatusBadgeComponent);
