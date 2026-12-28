import { useEffect, useState } from 'react';
import { SafeAreaView, Text } from 'react-native';
import { Asset } from 'expo-asset';
import * as Linking from 'expo-linking';

const MODELE = require('../assets/modele.bin');

export default function Connexion() {
  const [total, setTotal] = useState(0);
  const [taille, setTaille] = useState(0);

  useEffect(() => {
    fetch(Asset.fromModule(MODELE).uri)
      .then((reponse) => reponse.arrayBuffer())
      .then((contenu) => setTaille(contenu.byteLength));
  }, []);

  const connecter = () => {
    const retour = encodeURIComponent(Linking.createURL('retour'));
    window.location.assign('https://test.supabase.co/auth/v1/authorize?provider=google&redirect_to=' + retour);
  };

  return (
    <SafeAreaView>
      <Text>ECRAN-CONNEXION</Text>
      <Text>{'ASSET ' + taille + ' octets'}</Text>
      <Text onPress={() => setTotal((valeur) => valeur + 1)}>COMPTER</Text>
      <Text>{'TOTAL ' + total}</Text>
      <Text onPress={connecter}>GOOGLE</Text>
    </SafeAreaView>
  );
}
