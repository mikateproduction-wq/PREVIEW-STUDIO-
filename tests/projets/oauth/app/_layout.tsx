import { DarkTheme, Stack, ThemeProvider } from 'expo-router';

export default function Racine() {
  return (
    <ThemeProvider value={{ ...DarkTheme }}>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
