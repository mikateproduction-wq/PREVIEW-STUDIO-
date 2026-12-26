import React, { useState } from 'react';
import { View, Text, TouchableOpacity, TouchableHighlight, Pressable, Button, ScrollView, SafeAreaView } from 'react-native';
import { useRouter, Link } from 'expo-router';

export default function Boutons() {
  const [n, setN] = useState(0);
  const [log, setLog] = useState('-');
  const router = useRouter();
  const hit = (name: string) => { setN((v) => v + 1); setLog(name); };
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 12 }}>
        <Text>COMPTEUR:{n}</Text>
        <Text>DERNIER:{log}</Text>
        <TouchableOpacity onPress={() => hit('TO')} style={{ padding: 10, backgroundColor: '#eee' }}>
          <Text>BTN-TOUCHABLE</Text>
        </TouchableOpacity>
        <TouchableHighlight onPress={() => hit('TH')} style={{ padding: 10 }}>
          <Text>BTN-HIGHLIGHT</Text>
        </TouchableHighlight>
        <Pressable onPress={() => hit('PR')} style={{ padding: 10 }}>
          <Text>BTN-PRESSABLE</Text>
        </Pressable>
        <Pressable onPress={() => hit('PRFN')} style={({ pressed }) => ({ padding: 10, opacity: pressed ? 0.5 : 1 })}>
          {({ pressed }) => <Text>BTN-PRESSABLE-FN{pressed ? '!' : ''}</Text>}
        </Pressable>
        <Text onPress={() => hit('TXT')} style={{ padding: 10 }}>BTN-TEXTE</Text>
        <View style={{ padding: 4 }}>
          <Button title="BTN-NATIF" onPress={() => hit('BTN')} />
        </View>
        <TouchableOpacity onPress={() => hit('NESTED')} style={{ padding: 10 }}>
          <View><View><Text>BTN-IMBRIQUE</Text></View></View>
        </TouchableOpacity>
        <TouchableOpacity disabled onPress={() => hit('DISABLED')} style={{ padding: 10 }}>
          <Text>BTN-DESACTIVE</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push('/deux')} style={{ padding: 10 }}>
          <Text>BTN-ROUTER</Text>
        </TouchableOpacity>
        <Link href="/deux" asChild>
          <TouchableOpacity style={{ padding: 10 }}><Text>BTN-LINK</Text></TouchableOpacity>
        </Link>
      </ScrollView>
    </SafeAreaView>
  );
}
