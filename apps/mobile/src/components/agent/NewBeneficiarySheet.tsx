/**
 * Inline new-beneficiary entry, shown in the conversation when the user taps "nouveau
 * numero" rather than picking a recent contact.
 *
 * `createTransferRequestSchema` accepts a `newBeneficiary` inline, so the transfer does not
 * need a separate round trip to create the contact first — which also means a user adding a
 * number and sending in one go produces exactly one idempotent mutation.
 */
import { memo, useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import type { PayoutCountry, PayoutOperator } from '@corridor/shared';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';
import { Button } from '@/components/ui/Button';
import { GlassSurface } from '@/components/ui/GlassSurface';
import { Input } from '@/components/ui/Input';
import { PhoneInput, emptyBeneficiaryPhone } from '@/components/ui/PhoneInput';
import type { PhoneInputValue } from '@/components/ui/PhoneInput';

export interface NewBeneficiaryDraft {
  readonly fullName: string;
  readonly msisdnE164: string;
  readonly country: PayoutCountry;
  readonly operator: PayoutOperator;
  readonly saveToContacts: boolean;
}

export interface NewBeneficiarySheetProps {
  onConfirm: (draft: NewBeneficiaryDraft) => void;
  onCancel: () => void;
  isDisabled?: boolean;
  testID?: string;
}

function NewBeneficiarySheetComponent({
  onConfirm,
  onCancel,
  isDisabled = false,
  testID,
}: NewBeneficiarySheetProps): React.JSX.Element {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState<PhoneInputValue>(emptyBeneficiaryPhone);
  const [saveToContacts, setSaveToContacts] = useState(true);

  // `createBeneficiaryRequestSchema` requires 2..140 characters for the name.
  const isNameValid = fullName.trim().length >= 2 && fullName.trim().length <= 140;
  const canConfirm = isNameValid && phone.isValid && !isDisabled;

  const handleConfirm = useCallback(() => {
    if (!canConfirm) return;
    onConfirm({
      fullName: fullName.trim(),
      msisdnE164: phone.e164,
      country: phone.country,
      operator: phone.operator,
      saveToContacts,
    });
  }, [canConfirm, fullName, onConfirm, phone, saveToContacts]);

  return (
    <GlassSurface radius="2xl" className="gap-4 p-4" testID={testID}>
      <Input
        label="Nom du beneficiaire"
        value={fullName}
        onChangeText={setFullName}
        placeholder="Prenom et nom"
        autoCapitalize="words"
        maxLength={140}
        hasError={fullName !== '' && !isNameValid}
        errorMessage="Indiquez au moins 2 caracteres."
        testID="input-beneficiary-name"
      />

      <PhoneInput
        mode="BENEFICIARY"
        value={phone}
        onChange={setPhone}
        label="Numero mobile money"
        testID="input-beneficiary-phone"
      />

      <Pressable
        onPress={() => setSaveToContacts((current) => !current)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: saveToContacts }}
        className="flex-row items-center gap-2"
      >
        <View
          className={`h-5 w-5 items-center justify-center rounded border ${
            saveToContacts ? 'border-accent-primary bg-accent-glow' : 'border-border-glass'
          }`}
        >
          {saveToContacts ? (
            <Check size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} color={colors.accentPrimary} />
          ) : null}
        </View>
        <Text className="font-body text-sm text-text-muted">Enregistrer dans mes contacts</Text>
      </Pressable>

      <View className="gap-2">
        <Button
          label="Continuer"
          onPress={handleConfirm}
          disabled={!canConfirm}
          testID="button-confirm-beneficiary"
        />
        <Button label="Annuler" onPress={onCancel} variant="ghost" />
      </View>
    </GlassSurface>
  );
}

export const NewBeneficiarySheet = memo(NewBeneficiarySheetComponent);
