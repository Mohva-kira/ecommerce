/**
 * The glassmorphic recap cartridge (ui-context.md "Glassmorphic Summary Card").
 *
 * Two things the spec pins down and this component implements literally:
 *
 *  - **A gradient luminous border.** Drawn as a `LinearGradient` one point larger than
 *    the card on every side, with the glass surface inset on top of it. React Native
 *    cannot paint a gradient *into* a border, so the gradient is the backdrop and the
 *    card covers all but its 1px frame.
 *  - **Clearly separated fee lines.** Each line is its own row with a hairline rule, and
 *    the amount column is monospace so the figures align vertically — the same reason
 *    ui-context.md mandates JetBrains Mono for amounts on the admin side.
 *
 * It also discloses the rounding residual. architecture.md invariant #5 forbids a hidden
 * FX margin, and flooring the conversion drops up to one franc per transfer; hiding
 * that is precisely the hidden margin the invariant is about. `Quote` carries the
 * residual as an exact rational for this purpose.
 */
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { Text, View } from 'react-native';
import { colors } from '@/theme/tokens';

export type SummaryLineKind = 'DEBIT' | 'FEE' | 'CONVERTED' | 'CREDITED' | 'ROUNDING';

export interface SummaryLine {
  readonly label: string;
  /** Already formatted through `@corridor/shared`; the card never does arithmetic. */
  readonly value: string;
  readonly kind: SummaryLineKind;
  /** Secondary note under the line, e.g. the parity or the delivery estimate. */
  readonly note?: string;
}

export interface SummaryCardProps {
  title: string;
  lines: readonly SummaryLine[];
  /** The headline figure, e.g. what the beneficiary receives. */
  highlightLabel: string;
  highlightValue: string;
  footnote?: string;
  isLoading?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  testID?: string;
}

/** `CREDITED` is the outcome, so it is emphasised; `ROUNDING` is a disclosure. */
const LABEL_CLASS: Readonly<Record<SummaryLineKind, string>> = {
  DEBIT: 'text-text-muted',
  FEE: 'text-text-muted',
  CONVERTED: 'text-text-muted',
  CREDITED: 'text-text-primary',
  ROUNDING: 'text-text-muted',
};

const VALUE_CLASS: Readonly<Record<SummaryLineKind, string>> = {
  DEBIT: 'text-text-primary',
  FEE: 'text-text-primary',
  CONVERTED: 'text-text-primary',
  CREDITED: 'text-state-success',
  ROUNDING: 'text-text-muted',
};

function SummaryCardComponent({
  title,
  lines,
  highlightLabel,
  highlightValue,
  footnote,
  isLoading = false,
  hasError = false,
  errorMessage,
  testID,
}: SummaryCardProps): React.JSX.Element {
  return (
    // The gradient is the luminous frame. 1px of padding is all that shows through.
    <LinearGradient
      colors={[colors.borderHighlight, colors.accentGlow, colors.borderGlass]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ borderRadius: 17, padding: 1 }}
      testID={testID}
    >
      <View className="overflow-hidden rounded-2xl bg-bg-base">
        <View className="bg-glass-surface p-4">
          <Text className="font-display text-sm uppercase tracking-wide text-text-muted">
            {title}
          </Text>

          {hasError ? (
            <Text className="mt-3 font-body text-sm text-state-error">
              {errorMessage ?? 'Impossible de calculer le recapitulatif.'}
            </Text>
          ) : (
            <>
              <View className="mt-4">
                <Text className="font-body text-xs text-text-muted">{highlightLabel}</Text>
                <Text className="mt-1 font-display text-3xl text-text-primary">
                  {isLoading ? '—' : highlightValue}
                </Text>
              </View>

              <View className="mt-4 gap-0">
                {lines.map((line, index) => (
                  <View
                    key={`${line.kind}:${line.label}`}
                    className={`flex-row items-start justify-between py-2.5 ${
                      index === 0 ? '' : 'border-t border-border-glass'
                    }`}
                  >
                    <View className="flex-1 pr-3">
                      <Text className={`font-body text-sm ${LABEL_CLASS[line.kind]}`}>
                        {line.label}
                      </Text>
                      {line.note !== undefined ? (
                        <Text className="mt-0.5 font-body text-xs text-text-muted">{line.note}</Text>
                      ) : null}
                    </View>
                    <Text className={`font-mono text-sm ${VALUE_CLASS[line.kind]}`}>
                      {isLoading ? '—' : line.value}
                    </Text>
                  </View>
                ))}
              </View>

              {footnote !== undefined ? (
                <Text className="mt-3 font-body text-xs leading-4 text-text-muted">{footnote}</Text>
              ) : null}
            </>
          )}
        </View>
      </View>
    </LinearGradient>
  );
}

export const SummaryCard = memo(SummaryCardComponent);
