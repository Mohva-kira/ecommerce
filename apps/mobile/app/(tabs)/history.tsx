/**
 * Transfer history.
 *
 * Statuses are rendered through `StatusBadge`, so `PAYOUT_UNKNOWN`,
 * `RECONCILIATION_REQUIRED` and `CAPTURE_FAILED` read as "en cours de verification" here
 * exactly as they do on the live transfer screen — a user must not see one word in the
 * receipt and another in the list.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import type { Transfer } from '@corridor/shared';
import { transferApi } from '@/api/endpoints';
import { isApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-client';
import { Screen } from '@/components/layout';
import { GlassSurface, ShimmerSkeleton, StatusBadge } from '@/components/ui';
import { messageForCode } from '@/i18n/errors.fr';
import { formatWireAmount } from '@/lib/money';
import { colors } from '@/theme/tokens';

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export default function HistoryScreen(): React.JSX.Element {
  const query = useInfiniteQuery({
    queryKey: queryKeys.transfers,
    queryFn: ({ pageParam }) =>
      transferApi.list(pageParam === undefined ? {} : { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined),
  });

  const transfers = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );

  const renderItem = useCallback(
    ({ item }: { item: Transfer }) => (
      <Pressable
        onPress={() => router.push({ pathname: '/transfer/receipt', params: { id: item.id } })}
        accessibilityRole="button"
        accessibilityLabel={`Transfert ${item.reference}`}
        className="mb-3"
      >
        <GlassSurface radius="2xl" className="p-4">
          <View className="flex-row items-start justify-between">
            <View className="flex-1 pr-3">
              <Text className="font-body-medium text-base text-text-primary" numberOfLines={1}>
                {item.beneficiary.fullName}
              </Text>
              <Text className="mt-0.5 font-mono text-xs text-text-muted">
                {item.beneficiary.msisdnE164}
              </Text>
              <Text className="mt-2 font-body text-xs text-text-muted">
                {formatDate(item.createdAt)}
              </Text>
            </View>
            <View className="items-end">
              <Text className="font-mono text-sm text-text-primary">
                {formatWireAmount(item.grossEurCents, 'EUR')}
              </Text>
              <Text className="mt-0.5 font-mono text-xs text-text-muted">
                {formatWireAmount(item.payoutXofUnits, 'XOF')}
              </Text>
              <View className="mt-2">
                <StatusBadge status={item.status} />
              </View>
            </View>
          </View>
        </GlassSurface>
      </Pressable>
    ),
    [],
  );

  if (query.isPending) {
    return (
      <Screen title="Historique" edges={['top']}>
        <View className="gap-3 px-5 pt-2">
          <ShimmerSkeleton height={112} radius="2xl" />
          <ShimmerSkeleton height={112} radius="2xl" />
          <ShimmerSkeleton height={112} radius="2xl" />
        </View>
      </Screen>
    );
  }

  return (
    <Screen title="Historique" edges={['top']} testID="screen-history">
      <FlatList
        className="px-5"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 96 }}
        data={transfers}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={colors.accentPrimary}
          />
        }
        ListEmptyComponent={
          <GlassSurface radius="2xl" className="p-6">
            <Text className="text-center font-body text-sm text-text-muted">
              {query.isError
                ? isApiError(query.error)
                  ? messageForCode(query.error.code)
                  : messageForCode(undefined)
                : 'Aucun transfert pour le moment.'}
            </Text>
          </GlassSurface>
        }
      />
    </Screen>
  );
}
