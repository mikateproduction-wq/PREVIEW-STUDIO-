import { View, Text } from 'react-native';

// Erreur levée à l'évaluation du module, pas au rendu.
const config: { url: string } = (undefined as unknown) as { url: string };
export const BASE = config.url;

export default function InitBoom() { return <View><Text>jamais</Text></View>; }
