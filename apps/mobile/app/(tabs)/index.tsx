/**
 * The agent-first conversational screen — the main tab.
 *
 * A vertical message thread between the agent and the sender, a floating bottom action bar
 * with amount pills and free entry, a recent-contacts carousel, live conversion at the
 * fixed parity, and shimmer skeletons while the quote resolves.
 *
 * All of the logic lives in `useTransferFlow`, `useQuote` and `useBeneficiaries`. This file
 * decides only what the dialogue looks like at each step, which is what
 * code-standards.md's "Isolation de la logique métier" asks for.
 *
 * The thread is built from the flow state rather than accumulated as a log, so a step back
 * (the user changes the amount from the recap) removes the messages that no longer apply
 * instead of leaving a stale "vous envoyez 100 €" above the new figure.
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  DEFAULT_MAX_TRANSFER_EUR_CENTS,
  DEFAULT_MIN_TRANSFER_EUR_CENTS,
  EUR_XOF_PARITY_DISPLAY,
  SUGGESTED_AMOUNTS_EUR_CENTS,
  fromMinorUnits,
} from '@corridor/shared';
import type { Beneficiary } from '@corridor/shared';
import { Screen } from '@/components/layout';
import { AmountActionBar, ContactCarousel, NewBeneficiarySheet } from '@/components/agent';
import type { NewBeneficiaryDraft } from '@/components/agent/NewBeneficiarySheet';
import { AgentBubble, AnimatedNumber, Button, ShimmerSkeleton } from '@/components/ui';
import { useBeneficiaries } from '@/hooks/useBeneficiaries';
import { useQuote } from '@/hooks/useQuote';
import { FLOW_STEP, useTransferFlow } from '@/hooks/useTransferFlow';
import { formatEurCents, formatXof } from '@/lib/money';
import { useTransferFlowStore } from '@/store/transfer-flow.store';

export default function ConversationScreen(): React.JSX.Element {
  const flow = useTransferFlow();
  const setQuoteInStore = useTransferFlowStore((state) => state.setQuote);
  const { contacts, isLoading: contactsLoading, hasError: contactsError } = useBeneficiaries();
  const [isAddingBeneficiary, setAddingBeneficiary] = useState(false);

  // The corridor is known only once a target is chosen; until then the quote query stays
  // disabled and the screen shows the on-device preview at the legal parity.
  const corridor = useMemo(() => {
    if (flow.target === null) return null;
    return flow.target.kind === 'EXISTING'
      ? { country: flow.target.beneficiary.country, operator: flow.target.beneficiary.operator }
      : { country: flow.target.country, operator: flow.target.operator };
  }, [flow.target]);

  const quote = useQuote({
    amountEurCents: flow.amountEurCents,
    country: corridor?.country ?? 'CI',
    operator: corridor?.operator ?? 'ORANGE_MONEY',
    enabled: corridor !== null,
  });

  // Hand the resolved quote to the flow store: `toAuthorizing` refuses to open the step-up
  // sheet without one, which is how the amounts shown stay the amounts charged.
  const resolvedQuote = quote.quote;
  useEffect(() => {
    setQuoteInStore(resolvedQuote ?? null);
  }, [resolvedQuote, setQuoteInStore]);

  const handleSelectContact = useCallback(
    (contact: Beneficiary) => {
      setAddingBeneficiary(false);
      flow.setTarget({ kind: 'EXISTING', beneficiary: contact });
    },
    [flow],
  );

  const handleNewBeneficiary = useCallback(
    (draft: NewBeneficiaryDraft) => {
      setAddingBeneficiary(false);
      flow.setTarget({ kind: 'NEW', ...draft });
    },
    [flow],
  );

  const goToRecap = useCallback(() => {
    flow.toReview();
    router.push('/transfer/recap');
  }, [flow]);

  const targetName =
    flow.target === null
      ? ''
      : flow.target.kind === 'EXISTING'
        ? flow.target.beneficiary.fullName
        : flow.target.fullName;

  const previewXofUnits = quote.preview?.payoutXofUnits ?? 0n;
  const payoutXofUnits =
    resolvedQuote === undefined ? previewXofUnits : fromMinorUnits(resolvedQuote.payoutXofUnits);

  return (
    <Screen edges={['top']} testID="screen-conversation">
      <ScrollView
        className="flex-1 px-5"
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
      >
        <AgentBubble
          author="AGENT"
          text="Bonjour. Combien souhaitez-vous envoyer aujourd&#39;hui ?"
        />

        {flow.amountEurCents !== null ? (
          <>
            <AgentBubble author="USER" text={formatEurCents(flow.amountEurCents)} />

            {/* Live conversion at the fixed parity. The figure is the on-device preview
                until the server-issued quote lands, and is labelled as such. */}
            <AgentBubble author="AGENT">
              <View>
                <Text className="font-body text-sm text-text-muted">
                  {resolvedQuote === undefined
                    ? 'Soit environ, a la parite officielle :'
                    : 'Le beneficiaire recevra :'}
                </Text>
                <View className="mt-1">
                  <AnimatedNumber
                    value={payoutXofUnits}
                    format={formatXof}
                    testID="live-conversion"
                  />
                </View>
                <Text className="mt-1 font-mono text-xs text-text-muted">
                  1 EUR = {EUR_XOF_PARITY_DISPLAY} FCFA
                </Text>
                {resolvedQuote === undefined ? (
                  <Text className="mt-1 font-body text-xs text-text-muted">
                    Estimation avant frais. Le montant exact apparait au recapitulatif.
                  </Text>
                ) : null}
              </View>
            </AgentBubble>
          </>
        ) : null}

        {flow.amountEurCents !== null && flow.target === null ? (
          <AgentBubble author="AGENT" text="A qui souhaitez-vous l&#39;envoyer ?">
            <View className="mt-3 -mr-4">
              <ContactCarousel
                contacts={contacts}
                onSelect={handleSelectContact}
                onAddNew={() => setAddingBeneficiary(true)}
                isLoading={contactsLoading}
                hasError={contactsError}
                testID="contacts-carousel"
              />
            </View>
          </AgentBubble>
        ) : null}

        {isAddingBeneficiary ? (
          <View className="mb-3">
            <NewBeneficiarySheet
              onConfirm={handleNewBeneficiary}
              onCancel={() => setAddingBeneficiary(false)}
              testID="new-beneficiary"
            />
          </View>
        ) : null}

        {flow.target !== null ? (
          <>
            <AgentBubble author="USER" text={targetName} />
            {quote.isLoading ? (
              // Shimmer while the quote and the compliance pre-check resolve, per
              // ui-context.md's skeleton-loader pattern.
              <View className="mb-3 self-start" testID="quote-skeleton">
                <ShimmerSkeleton height={96} width="86%" radius="2xl" />
              </View>
            ) : quote.hasError ? (
              <AgentBubble author="AGENT" hasError text={quote.errorMessage} />
            ) : (
              <AgentBubble
                author="AGENT"
                text="Voici le detail avant validation. Les frais sont affiches sans marge de change."
              />
            )}
          </>
        ) : null}

        {flow.hasError ? <AgentBubble author="AGENT" hasError text={flow.errorMessage} /> : null}
      </ScrollView>

      <View className="px-4 pb-6">
        {flow.step === FLOW_STEP.AMOUNT || flow.target === null ? (
          <AmountActionBar
            value={flow.amountEurCents}
            onSubmit={flow.setAmount}
            minEurCents={DEFAULT_MIN_TRANSFER_EUR_CENTS}
            maxEurCents={DEFAULT_MAX_TRANSFER_EUR_CENTS}
            suggestions={SUGGESTED_AMOUNTS_EUR_CENTS}
            testID="amount-action-bar"
          />
        ) : (
          <Button
            label="Voir le recapitulatif"
            onPress={goToRecap}
            disabled={resolvedQuote === undefined}
            isLoading={quote.isLoading}
            testID="button-go-recap"
          />
        )}
      </View>
    </Screen>
  );
}
