import { Tabs } from 'expo-router';
import { Clock3, MessageSquareDashed, User } from 'lucide-react-native';
import { BlurView } from 'expo-blur';
import { blur, colors, ICON_SIZE, ICON_STROKE } from '@/theme/tokens';

export default function TabsLayout(): React.JSX.Element {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accentPrimary,
        tabBarInactiveTintColor: colors.textMuted,
        // The tab bar is itself a glass surface: translucent, blurred, hairline top edge.
        tabBarStyle: {
          position: 'absolute',
          borderTopWidth: 1,
          borderTopColor: colors.borderGlass,
          backgroundColor: colors.glassSurface,
          elevation: 0,
        },
        tabBarBackground: () => (
          <BlurView
            intensity={blur.surfaceIntensity}
            tint="dark"
            style={{ position: 'absolute', inset: 0 }}
          />
        ),
        tabBarLabelStyle: { fontFamily: 'Inter_500Medium', fontSize: 11 },
        sceneStyle: { backgroundColor: colors.bgBase },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Envoyer',
          tabBarIcon: ({ color }) => (
            <MessageSquareDashed size={ICON_SIZE.lg} strokeWidth={ICON_STROKE} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'Historique',
          tabBarIcon: ({ color }) => (
            <Clock3 size={ICON_SIZE.lg} strokeWidth={ICON_STROKE} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profil',
          tabBarIcon: ({ color }) => (
            <User size={ICON_SIZE.lg} strokeWidth={ICON_STROKE} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
