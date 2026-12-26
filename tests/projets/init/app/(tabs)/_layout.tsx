import { Tabs } from 'expo-router';
export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Sain' }} />
      <Tabs.Screen name="initboom" options={{ title: 'InitKO' }} />
      <Tabs.Screen name="autre" options={{ title: 'Autre' }} />
    </Tabs>
  );
}
