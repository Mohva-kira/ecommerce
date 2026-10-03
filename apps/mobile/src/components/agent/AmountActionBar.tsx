/**
 * The floating bottom action bar (ui-context.md "Bottom Action Bar"): quick-pick pills and
 * a free-entry field.
 *
 * Free entry is parsed with `parseMajorUnits` from `@corridor/shared`, which returns null
 * on anything it cannot parse exactly and never uses `parseFloat`. "50,5" becomes 5050
 * cents; "50,555" is rejected rather than silently truncated. The component therefore
 * cannot produce a float amount even if the user tries.
 */
import { memo, useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { ArrowRight } from 'lucide-react-native';
import { CURRENCY, SUGGESTED_AMOUNTS_EUR_CENTS, parseMajorUnits } from '@corridor/shared';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';
import { AmountPill } from '@/components/ui/AmountPill';
import { Button } from '@/components/ui/Button';
import { GlassSurface } from '@/components/ui/GlassSurface';
import { Input } from '@/components/ui/Input';
import { formatEurCents } from '@/lib/money';

export interface AmountActionBarProps {
  /** The currently committed amount, in EUR cents. */
  value: bigint | null;
  onSubmit: (amountEurCents: bigint) => void;
  /** Corridor bounds from `corridorLimitsSchema`, so the bar rejects before the server. */
  minEurCents: bigint;
  maxEurCents: bigint;
  /** Quick-pick amounts; defaults to the shared suggestions. */
  suggestions?: readonly bigint[];
  isDisabled?: boolean;
  testID?: string;
}

function AmountActionBarComponent({
  value,
  onSubmit,
  minEurCents,
  maxEurCents,
  suggestions = SUGGESTED_AMOUNTS_EUR_CENTS,
  isDisabled = false,
  testID,
}: AmountActionBarProps): React.JSX.Element {
  const [typed, setTyped] = useState('');

  /** The amount currently expressed by the free-entry field, or null if unparseable. */
  const typedAmount = useMemo(
    () => (typed.trim() === '' ? null : parseMajorUnits(typed, CURRENCY.EUR)),
    [typed],
  );

  const boundsError = useMemo(() => {
    if (typedAmount === null) return undefined;
    if (typedAmount < minEurCents) return `Minimum ${formatEurCents(minEurCents)}`;
    if (typedAmount > maxEurCents) return `Maximum ${formatEurCents(maxEurCents)}`;
    return undefined;
  }, [maxEurCents, minEurCents, typedAmount]);

  const parseError =
    typed.trim() !== '' && typedAmount === null ? 'Montant invalide.' : undefined;

  const handlePill = useCallback(
    (amount: bigint) => {
      setTyped('');
      onSubmit(amount);
    },
    [onSubmit],
  );

  const handleFreeEntry = useCallback(() => {
    if (typedAmount === null || boundsError !== undefined) return;
    setTyped('');
    onSubmit(typedAmount);
  }, [boundsError, onSubmit, typedAmount]);

  const canSubmit = typedAmount !== null && boundsError === undefined && !isDisabled;

  return (
    <GlassSurface radius="3xl" elevation="elevated" className="px-4 pb-4 pt-3" testID={testID}>
      <View className="flex-row flex-wrap gap-2">
        {suggestions.map((amount) => (
          <AmountPill
            key={amount.toString()}
            amountEurCents={amount}
            onPress={handlePill}
            isSelected={value === amount}
            disabled={isDisabled}
            testID={`pill-${amount.toString()}`}
          />
        ))}
      </View>

      <View className="mt-3 flex-row items-end gap-2">
        <View className="flex-1">
          <Input
            value={typed}
            onChangeText={setTyped}
            placeholder="Autre montant en euros"
            keyboardType="decimal-pad"
            editable={!isDisabled}
            mono
            hasError={parseError !== undefined || boundsError !== undefined}
            errorMessage={parseError ?? boundsError}
            onSubmitEditing={handleFreeEntry}
            returnKeyType="send"
            testID="input-free-amount"
          />
        </View>
        <View className="w-14">
          <Button
            label=""
            onPress={handleFreeEntry}
            disabled={!canSubmit}
            fullWidth
            icon={
              <ArrowRight
                size={ICON_SIZE.lg}
                strokeWidth={ICON_STROKE}
                color={colors.textPrimary}
              />
            }
            testID="button-submit-amount"
          />
        </View>
      </View>

      {value !== null ? (
        <Text className="mt-2 font-body text-xs text-text-muted">
          Montant retenu : {formatEurCents(value)}
        </Text>
      ) : null}
    </GlassSurface>
  );
}

export const AmountActionBar = memo(AmountActionBarComponent);
