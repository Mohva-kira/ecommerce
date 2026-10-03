/**
 * Recent-contacts carousel (ui-context.md "carrousels de contacts récents").
 *
 * A horizontal `FlatList` rather than a mapped `ScrollView`: the list is windowed, so a
 * user with forty contacts does not mount forty glass cards — each one carries a BlurView,
 * which is the most expensive thing on the screen.
 *
 * In development the list includes the seeded STUB scenario contacts, with the scenario
 * spelled out, so all five pay-out paths are one tap away.
 */
import { memo, useCallback } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { UserPlus } from 'lucide-react-native';
import type { Beneficiary } from '@corridor/shared';
import { colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';
import { GlassSurface } from '@/components/ui/GlassSurface';
import { ShimmerSkeleton } from '@/components/ui/ShimmerSkeleton';

export interface ContactCarouselProps {
  contacts: readonly Beneficiary[];
  onSelect: (contact: Beneficiary) => void;
  onAddNew: () => void;
  selectedId?: string;
  isLoading?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  testID?: string;
}

function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part.charAt(0).toUpperCase()).join('');
}

interface ContactCardProps {
  contact: Beneficiary;
  isSelected: boolean;
  onSelect: (contact: Beneficiary) => void;
}

const ContactCard = memo(function ContactCard({
  contact,
  isSelected,
  onSelect,
}: ContactCardProps): React.JSX.Element {
  const handlePress = useCallback(() => onSelect(contact), [contact, onSelect]);

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${contact.fullName}, ${contact.msisdnE164}`}
      className="mr-3 w-36"
    >
      <GlassSurface
        radius="2xl"
        elevation={isSelected ? 'elevated' : 'surface'}
        className={`p-3 ${isSelected ? 'border-accent-primary' : ''}`}
      >
        <View className="h-9 w-9 items-center justify-center rounded-full border border-border-highlight bg-glass-elevated">
          <Text className="font-display text-xs text-text-primary">
            {initials(contact.fullName)}
          </Text>
        </View>
        <Text className="mt-2 font-body-medium text-sm text-text-primary" numberOfLines={1}>
          {contact.nickname ?? contact.fullName}
        </Text>
        <Text className="mt-0.5 font-mono text-[11px] text-text-muted" numberOfLines={1}>
          {contact.msisdnE164}
        </Text>
      </GlassSurface>
    </Pressable>
  );
});

function ContactCarouselComponent({
  contacts,
  onSelect,
  onAddNew,
  selectedId,
  isLoading = false,
  hasError = false,
  errorMessage,
  testID,
}: ContactCarouselProps): React.JSX.Element {
  const renderItem = useCallback(
    ({ item }: { item: Beneficiary }) => (
      <ContactCard contact={item} isSelected={item.id === selectedId} onSelect={onSelect} />
    ),
    [onSelect, selectedId],
  );

  if (isLoading) {
    return (
      <View className="flex-row gap-3" testID={testID}>
        <ShimmerSkeleton height={96} width={144} radius="2xl" />
        <ShimmerSkeleton height={96} width={144} radius="2xl" />
      </View>
    );
  }

  if (hasError) {
    return (
      <Text className="font-body text-sm text-state-error" testID={testID}>
        {errorMessage ?? 'Impossible de charger vos contacts.'}
      </Text>
    );
  }

  return (
    <FlatList
      testID={testID}
      horizontal
      showsHorizontalScrollIndicator={false}
      data={contacts}
      keyExtractor={(item) => item.id}
      renderItem={renderItem}
      initialNumToRender={4}
      windowSize={3}
      removeClippedSubviews
      ListFooterComponent={
        <Pressable
          onPress={onAddNew}
          accessibilityRole="button"
          accessibilityLabel="Ajouter un nouveau beneficiaire"
          className="w-36"
        >
          <GlassSurface radius="2xl" className="items-center justify-center p-3" withBlur={false}>
            <UserPlus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE} color={colors.accentPrimary} />
            <Text className="mt-2 text-center font-body-medium text-sm text-text-primary">
              Nouveau numero
            </Text>
          </GlassSurface>
        </Pressable>
      }
    />
  );
}

export const ContactCarousel = memo(ContactCarouselComponent);
