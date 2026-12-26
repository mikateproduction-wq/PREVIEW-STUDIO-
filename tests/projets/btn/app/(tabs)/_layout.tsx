import { Tabs } from 'expo-router';
export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Boutons' }} />
      <Tabs.Screen name="deux" options={{ title: 'Deux' }} />
    </Tabs>
  );
}
