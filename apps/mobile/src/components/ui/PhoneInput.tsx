/**
 * Phone / MSISDN entry with a country picker limited to the supported corridors.
 *
 * The legacy app hardcoded a `+223` (Mali) regex while the launch corridors are Côte
 * d'Ivoire `+225` and Senegal `+221`. Nothing is hardcoded here: the country list comes
 * from `SUPPORTED_CORRIDORS`, the dial prefix from `COUNTRY_DIAL_PREFIX`, the national
 * number length from `COUNTRY_MSISDN_LENGTH`, and validation from
 * `isValidMsisdnForCountry` — all in `@corridor/shared`. Adding a corridor server-side
 * adds it here with no code change.
 *
 * `mode` distinguishes the two uses: `SENDER` is the user's own European phone (free
 * E.164, validated by `phoneE164Schema`), `BENEFICIARY` is a wallet number in a
 * destination country (validated against that country's plan).
 */
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import {
  COUNTRY_DIAL_PREFIX,
  COUNTRY_MSISDN_LENGTH,
  SUPPORTED_CORRIDORS,
  isValidMsisdnForCountry,
  phoneE164Schema,
} from '@corridor/shared';
import type { PayoutCountry, PayoutOperator } from '@corridor/shared';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';
import { GlassSurface } from './GlassSurface';

export type PhoneInputMode = 'SENDER' | 'BENEFICIARY';

export interface PhoneInputValue {
  /** The full E.164 number, prefix included. Empty while incomplete. */
  readonly e164: string;
  readonly country: PayoutCountry;
  readonly operator: PayoutOperator;
  readonly isValid: boolean;
}

export interface PhoneInputProps {
  mode: PhoneInputMode;
  value: PhoneInputValue;
  onChange: (value: PhoneInputValue) => void;
  label?: string;
  hasError?: boolean;
  errorMessage?: string;
  autoFocus?: boolean;
  testID?: string;
}

const COUNTRY_NAME_FR: Readonly<Record<string, string>> = {
  CI: "Cote d'Ivoire",
  SN: 'Senegal',
  BF: 'Burkina Faso',
  ML: 'Mali',
  TG: 'Togo',
  BJ: 'Benin',
  NE: 'Niger',
  GW: 'Guinee-Bissau',
};

const OPERATOR_NAME: Readonly<Record<string, string>> = {
  ORANGE_MONEY: 'Orange Money',
  MTN_MOMO: 'MTN MoMo',
  WAVE: 'Wave',
  MOOV: 'Moov Money',
};

interface CorridorOption {
  readonly country: PayoutCountry;
  readonly operator: PayoutOperator;
}

/**
 * The pickable corridors, derived from the shared set rather than listed here. The set
 * holds `"CI:ORANGE_MONEY"` strings, so they are split back into the pair.
 */
function supportedOptions(): readonly CorridorOption[] {
  return [...SUPPORTED_CORRIDORS].map((entry) => {
    const [country = 'CI', operator = 'ORANGE_MONEY'] = entry.split(':');
    return { country: country as PayoutCountry, operator: operator as PayoutOperator };
  });
}

/** The sender's own number: European corridor, so no country picker, just E.164. */
function validateSender(national: string): boolean {
  return phoneE164Schema.safeParse(national).success;
}

function PhoneInputComponent({
  mode,
  value,
  onChange,
  label,
  hasError = false,
  errorMessage,
  autoFocus = false,
  testID,
}: PhoneInputProps): React.JSX.Element {
  const [isPickerOpen, setPickerOpen] = useState(false);
  const options = useMemo(supportedOptions, []);

  const prefix = COUNTRY_DIAL_PREFIX[value.country];
  const expectedLength = COUNTRY_MSISDN_LENGTH[value.country];

  /** The national part currently typed, i.e. the E.164 value minus its prefix. */
  const national = value.e164.startsWith(prefix) ? value.e164.slice(prefix.length) : '';

  const handleDigits = useCallback(
    (raw: string) => {
      const digits = [...raw].filter((char) => char >= '0' && char <= '9').join('');
      if (mode === 'SENDER') {
        const e164 = digits === '' ? '' : `+${digits}`;
        onChange({ ...value, e164, isValid: validateSender(e164) });
        return;
      }
      const trimmed = digits.slice(0, expectedLength);
      const e164 = trimmed === '' ? '' : `${prefix}${trimmed}`;
      onChange({
        ...value,
        e164,
        isValid: e164 !== '' && isValidMsisdnForCountry(e164, value.country),
      });
    },
    [expectedLength, mode, onChange, prefix, value],
  );

  const handlePickCorridor = useCallback(
    (option: CorridorOption) => {
      setPickerOpen(false);
      const nextPrefix = COUNTRY_DIAL_PREFIX[option.country];
      const nextLength = COUNTRY_MSISDN_LENGTH[option.country];
      // The national part is kept but re-truncated: switching from a 10-digit to a
      // 9-digit plan must not leave an over-long number that silently fails later.
      const kept = national.slice(0, nextLength);
      const e164 = kept === '' ? '' : `${nextPrefix}${kept}`;
      onChange({
        country: option.country,
        operator: option.operator,
        e164,
        isValid: e164 !== '' && isValidMsisdnForCountry(e164, option.country),
      });
    },
    [national, onChange],
  );

  return (
    <View className="w-full" testID={testID}>
      {label !== undefined ? (
        <Text className="mb-2 font-body-medium text-sm text-text-muted">{label}</Text>
      ) : null}

      <View
        className={`h-14 flex-row items-center rounded-xl border bg-glass-surface px-3 ${
          hasError || (value.e164 !== '' && !value.isValid)
            ? 'border-state-error'
            : 'border-border-glass'
        }`}
      >
        {mode === 'BENEFICIARY' ? (
          <Pressable
            onPress={() => setPickerOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityLabel={`Pays de destination : ${COUNTRY_NAME_FR[value.country] ?? value.country}`}
            className="mr-2 flex-row items-center gap-1 border-r border-border-glass pr-3"
          >
            <Text className="font-mono text-base text-text-primary">{prefix}</Text>
            <ChevronDown size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} color={colors.textMuted} />
          </Pressable>
        ) : (
          <Text className="mr-2 font-mono text-base text-text-muted">+</Text>
        )}

        <TextInput
          value={mode === 'SENDER' ? value.e164.replace('+', '') : national}
          onChangeText={handleDigits}
          keyboardType="phone-pad"
          autoFocus={autoFocus}
          maxLength={mode === 'SENDER' ? 15 : expectedLength}
          placeholder={mode === 'SENDER' ? '33612345678' : '0'.repeat(expectedLength)}
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.accentPrimary}
          textContentType="telephoneNumber"
          accessibilityLabel={label ?? 'Numero de telephone'}
          className="flex-1 font-mono text-base text-text-primary"
        />

        {mode === 'BENEFICIARY' ? (
          <Text className="ml-2 font-body text-xs text-text-muted">
            {OPERATOR_NAME[value.operator] ?? value.operator}
          </Text>
        ) : null}
      </View>

      {isPickerOpen ? (
        <GlassSurface radius="2xl" elevation="elevated" className="mt-2">
          {options.map((option) => {
            const isSelected =
              option.country === value.country && option.operator === value.operator;
            return (
              <Pressable
                key={`${option.country}:${option.operator}`}
                onPress={() => handlePickCorridor(option)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                className="flex-row items-center justify-between px-4 py-3"
              >
                <View>
                  <Text className="font-body-medium text-sm text-text-primary">
                    {COUNTRY_NAME_FR[option.country] ?? option.country}
                  </Text>
                  <Text className="font-body text-xs text-text-muted">
                    {OPERATOR_NAME[option.operator] ?? option.operator} ·{' '}
                    {COUNTRY_DIAL_PREFIX[option.country]}
                  </Text>
                </View>
                {isSelected ? (
                  <Check
                    size={ICON_SIZE.md}
                    strokeWidth={ICON_STROKE}
                    color={colors.accentPrimary}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </GlassSurface>
      ) : null}

      {hasError && errorMessage !== undefined ? (
        <Text className="mt-2 font-body text-xs text-state-error">{errorMessage}</Text>
      ) : null}
    </View>
  );
}

export const PhoneInput = memo(PhoneInputComponent);

/** The initial value for a beneficiary field: the first supported corridor. */
export function emptyBeneficiaryPhone(): PhoneInputValue {
  const [first] = supportedOptions();
  return {
    e164: '',
    country: first?.country ?? ('CI' as PayoutCountry),
    operator: first?.operator ?? ('ORANGE_MONEY' as PayoutOperator),
    isValid: false,
  };
}

export function emptySenderPhone(): PhoneInputValue {
  return {
    e164: '',
    country: 'CI' as PayoutCountry,
    operator: 'ORANGE_MONEY' as PayoutOperator,
    isValid: false,
  };
}
