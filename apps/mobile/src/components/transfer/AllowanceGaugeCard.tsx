/**
 * The remaining-allowance gauge, built from the `ceiling*` fields of `UserProfile`.
 *
 * The bar is sized from `allowanceRatio`, which divides two BigInts scaled to basis points
 * — the only number that reaches a float here is a width percentage, never an amount.
 *
 * The window label matters: the profile carries `ceilingWindowStart` / `ceilingWindowEnd`
 * because the ceiling window itself is an open question in progress-tracker.md
 * (ROLLING_30D vs CALENDAR_MONTH). The client shows the dates the server computed rather
 * than claiming "ce mois-ci", which would be wrong under the rolling default.
 */
import { memo } from 'react';
import { Text, View } from 'react-native';
import { ShieldCheck, TrendingUp } from 'lucide-react-native';
import type { KycTier } from '@corridor/shared';
import type { AllowanceGauge } from '@/hooks/useKycTier';
import { formatXof } from '@/lib/money';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';
import { Button } from '@/components/ui/Button';
import { GlassSurface } from '@/components/ui/GlassSurface';
import { ShimmerSkeleton } from '@/components/ui/ShimmerSkeleton';

export interface AllowanceGaugeCardProps {
  allowance: AllowanceGauge | null;
  tier: KycTier | undefined;
  isLoading?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  /** Shown when the user can still raise their ceiling. */
  onUpgrade?: () => void;
  testID?: string;
}

const TIER_LABEL: Readonly<Record<string, string>> = {
  TIER_0: 'Numero non verifie',
  TIER_1: 'Niveau 1 — verification allegee',
  TIER_2: 'Niveau 2 — verification complete',
};

function formatWindow(startIso: string, endIso: string): string {
  const format = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short' });
  return `${format.format(new Date(startIso))} au ${format.format(new Date(endIso))}`;
}

function AllowanceGaugeCardComponent({
  allowance,
  tier,
  isLoading = false,
  hasError = false,
  errorMessage,
  onUpgrade,
  testID,
}: AllowanceGaugeCardProps): React.JSX.Element {
  if (isLoading || allowance === null) {
    return (
      <GlassSurface radius="2xl" className="p-4" testID={testID}>
        <ShimmerSkeleton height={96} radius="2xl" />
      </GlassSurface>
    );
  }

  if (hasError) {
    return (
      <GlassSurface radius="2xl" className="p-4" testID={testID}>
        <Text className="font-body text-sm text-state-error">
          {errorMessage ?? 'Plafond indisponible.'}
        </Text>
      </GlassSurface>
    );
  }

  const percent = Math.round(allowance.ratio * 100);
  const isNearLimit = allowance.ratio >= 0.85;

  return (
    <GlassSurface radius="2xl" className="p-4" testID={testID}>
      <View className="flex-row items-center gap-2">
        <ShieldCheck size={ICON_SIZE.md} strokeWidth={ICON_STROKE} color={colors.accentPrimary} />
        <Text className="font-display text-sm text-text-primary">Plafond reglementaire</Text>
      </View>

      <Text className="mt-3 font-display text-2xl text-text-primary">
        {formatXof(allowance.remainingXofUnits)}
      </Text>
      <Text className="font-body text-xs text-text-muted">disponible</Text>

      {/* The bar. Width is the only percentage; the amounts above are BigInt-formatted. */}
      <View
        className="mt-3 h-2 w-full overflow-hidden rounded-full bg-glass-surface"
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: percent }}
      >
        <View
          style={{ width: `${String(percent)}%` }}
          className={`h-full rounded-full ${isNearLimit ? 'bg-state-warning' : 'bg-accent-primary'}`}
        />
      </View>

      <Text className="mt-2 font-mono text-xs text-text-muted">
        {formatXof(allowance.usedXofUnits)} / {formatXof(allowance.limitXofUnits)}
      </Text>
      <Text className="mt-1 font-body text-xs text-text-muted">
        Periode du {formatWindow(allowance.windowStart, allowance.windowEnd)}
      </Text>
      <Text className="mt-2 font-body text-xs text-text-muted">
        {tier === undefined ? '' : (TIER_LABEL[tier] ?? tier)}
      </Text>

      {onUpgrade !== undefined ? (
        <View className="mt-4">
          <Button
            label="Relever mon plafond"
            onPress={onUpgrade}
            variant="secondary"
            icon={
              <TrendingUp
                size={ICON_SIZE.md}
                strokeWidth={ICON_STROKE}
                color={colors.textPrimary}
              />
            }
            testID="button-upgrade-tier"
          />
        </View>
      ) : null}
    </GlassSurface>
  );
}

export const AllowanceGaugeCard = memo(AllowanceGaugeCardComponent);
