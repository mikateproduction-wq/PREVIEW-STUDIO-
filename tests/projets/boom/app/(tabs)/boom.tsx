import { Text } from 'react-native';
export default function Boom() {
  throw new Error('boom-expo-render');
  return <Text>never</Text>;
}
