import { Stack } from 'expo-router';
export default function Root() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={false}><Stack.Screen name="index" /></Stack.Protected>
      <Stack.Protected guard={true}><Stack.Screen name="login" /></Stack.Protected>
    </Stack>
  );
}
