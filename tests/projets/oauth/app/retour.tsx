import { useState } from 'react';
import { SafeAreaView, Text } from 'react-native';

export default function Retour() {
  const [jeton] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('access_token'));
  return (
    <SafeAreaView>
      <Text>{'CONNECTE ' + jeton}</Text>
    </SafeAreaView>
  );
}
