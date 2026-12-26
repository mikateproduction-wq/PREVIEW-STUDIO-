import React from 'react';
import { Text, View, Pressable } from 'react-native';
import { NavigationContainer, useNavigation, useRoute } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

function Btn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
}

function Home() {
  const navigation = useNavigation<any>();
  return (
    <View>
      <Text>HOME-SCREEN</Text>
      <Btn label="GO-DETAIL" onPress={() => navigation.navigate('Detail', { id: 42 })} />
    </View>
  );
}

function Detail() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  return (
    <View>
      <Text>DETAIL {String(route.params?.id)}</Text>
      <Btn label="GO-PUSH" onPress={() => navigation.push('Detail', { id: 7 })} />
      <Btn label="DETAIL-BACK" onPress={() => navigation.goBack()} />
    </View>
  );
}

function Profile() {
  return (
    <View>
      <Text>PROFILE-SCREEN</Text>
    </View>
  );
}

function Boom(): JSX.Element {
  throw new Error('boom-render');
}

function HomeStack() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="Home" component={Home} options={{ title: 'Accueil' }} />
      <Stack.Screen name="Detail" component={Detail} options={{ title: 'Détail' }} />
    </Stack.Navigator>
  );
}

export default function App() {
  return (
    <NavigationContainer>
      <Tabs.Navigator>
        <Tabs.Screen name="Accueil" component={HomeStack} />
        <Tabs.Screen name="Profil" component={Profile} />
        <Tabs.Screen name="Erreur" component={Boom} />
      </Tabs.Navigator>
    </NavigationContainer>
  );
}
