/**
 * The recap, and the step-up that authorizes the transfer.
 *
 * The fee breakdown is itemised and **the rounding residual is disclosed**. That is not a
 * nicety: architecture.md invariant #5 forbids a hidden FX margin, and flooring the
 * conversion keeps up to one franc per transfer. `Quote` carries the residual as an exact
 * rational for exactly this line, and progress-tracker.md records that the residual is
 * swept to an auditable `FX_ROUNDING` revenue account and "divulguee sur le recu".
 * Omitting it here would make the app the place where the invariant is broken.
 *
 * On a `CEILING_EXCEEDED` failure the screen routes into the Tier 2 KYC flow with the
 * `requiredTier` read from the error details — success criterion #4.
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { EUR_XOF_PARITY_DISPLAY } from '@corridor/shared';
import type { StepUpAssertion } from '@corridor/shared';
import { Screen } from '@/components/layout';
import { Button, GlassSurface, StepUpSheet, SummaryCard } from '@/components/ui';
import type { SummaryLine } from '@/components/ui';
import { FLOW_STEP, useTransferFlow } from '@/hooks/useTransferFlow';
import { useStepUp } from '@/hooks/useStepUp';
import { parseQuote } from '@/hooks/useQuote';
import { formatEurCents, formatResidual, formatXof } from '@/lib/money';
import { useTransferFlowStore } from '@/store/transfer-flow.store';

export default function RecapScreen(): React.JSX.Element {
  const flow = useTransferFlow();
  const quote = useTransferFlowStore((state) => state.quote);
  const stepUp = useStepUp();

  const parsed = useMemo(() => (quote === null ? null : parseQuote(quote)), [quote]);

  const beneficiaryName =
    flow.target === null
      ? ''
      : flow.target.kind === 'EXISTING'
        ? flow.target.beneficiary.fullName
        : flow.target.fullName;
  const beneficiaryMsisdn =
    flow.target === null
      ? ''
      : flow.target.kind === 'EXISTING'
        ? flow.target.beneficiary.msisdnE164
        : flow.target.msisdnE164;

  const lines = useMemo<readonly SummaryLine[]>(() => {
    if (parsed === null || quote === null) return [];
    return [
      { label: 'Montant debite', value: formatEurCents(parsed.grossEurCents), kind: 'DEBIT' },
      { label: 'Frais de service', value: formatEurCents(parsed.feeEurCents), kind: 'FEE' },
      {
        label: 'Montant converti',
        value: formatEurCents(parsed.principalEurCents),
        kind: 'CONVERTED',
        note: `1 EUR = ${EUR_XOF_PARITY_DISPLAY} FCFA — parite legale, sans marge`,
      },
      {
        label: 'Credite au beneficiaire',
        value: formatXof(parsed.payoutXofUnits),
        kind: 'CREDITED',
      },
      {
        // Invariant #5: the sub-franc residual is shown, not kept quietly.
        label: 'Arrondi non credite',
        value: `${formatResidual(parsed.residualNumerator, parsed.residualDenominator)} FCFA`,
        kind: 'ROUNDING',
        note: 'Le franc CFA n’a pas de centime : la fraction restante est tracee et auditee.',
      },
    ];
  }, [parsed, quote]);

  // Success criterion #4: a ceiling breach leads straight into Tier 2 collection.
  useEffect(() => {
    if (flow.tierRequirement !== null) {
      router.push({
        pathname: '/kyc/document-type',
        params: { requiredTier: flow.tierRequirement.requiredTier },
      });
    }
  }, [flow.tierRequirement]);

  // Once the transfer exists, the status screen owns the display.
  useEffect(() => {
    if (flow.transferId !== null) {
      router.replace({ pathname: '/transfer/status', params: { id: flow.transferId } });
    }
  }, [flow.transferId]);

  const authorize = useCallback(
    async (assertion: StepUpAssertion | null) => {
      if (assertion === null) return;
      await flow.submit(assertion);
    },
    [flow],
  );

  const deliveryNote =
    quote === null
      ? undefined
      : `Reception estimee en moins de ${String(quote.estimatedDeliverySeconds)} secondes.`;

  return (
    <Screen
      title="Recapitulatif"
      subtitle="Verifiez avant de confirmer"
      onBack={() => router.back()}
      testID="screen-recap"
    >
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: 32 }}>
        <GlassSurface radius="2xl" className="mb-4 p-4">
          <Text className="font-body text-xs text-text-muted">Beneficiaire</Text>
          <Text className="mt-1 font-display text-lg text-text-primary">{beneficiaryName}</Text>
          <Text className="mt-0.5 font-mono text-sm text-text-muted">{beneficiaryMsisdn}</Text>
        </GlassSurface>

        <SummaryCard
          title="Detail de l'operation"
          highlightLabel="Le beneficiaire recevra"
          highlightValue={parsed === null ? '' : formatXof(parsed.payoutXofUnits)}
          lines={lines}
          isLoading={quote === null}
          footnote={deliveryNote}
          testID="summary-card"
        />

        {flow.hasError ? (
          <GlassSurface radius="2xl" className="mt-4 p-4">
            <Text className="font-body text-sm text-state-error">{flow.errorMessage}</Text>
          </GlassSurface>
        ) : null}

        {flow.idempotencyKey !== null ? (
          <Text className="mt-4 font-mono text-[10px] text-text-muted" selectable>
            Reference d&apos;operation : {flow.idempotencyKey}
          </Text>
        ) : null}
      </ScrollView>

      <View className="px-5 pb-6">
        <Button
          label="Confirmer et payer"
          onPress={flow.openStepUp}
          disabled={quote === null}
          isLoading={flow.isSubmitting}
          testID="button-confirm-pay"
        />
      </View>

      <StepUpSheet
        isOpen={flow.step === FLOW_STEP.AUTHORIZING}
        title={
          parsed === null
            ? 'Autoriser le transfert'
            : `Envoyer ${formatEurCents(parsed.grossEurCents)} a ${beneficiaryName}`
        }
        subtitle="Cette validation reste sur votre appareil."
        methodHint={stepUp.methodHint}
        isLoading={stepUp.isLoading || flow.isSubmitting}
        hasError={stepUp.hasError}
        errorMessage={stepUp.errorMessage}
        showPinFallback={stepUp.showPinFallback}
        onBiometric={() => void stepUp.authorizeWithBiometric().then(authorize)}
        onPin={(pin) => void stepUp.authorizeWithPin(pin).then(authorize)}
        onRequestPinFallback={stepUp.requestPinFallback}
        onDismiss={() => {
          stepUp.reset();
          flow.cancelStepUp();
        }}
        testID="step-up-sheet"
      />
    </Screen>
  );
}
