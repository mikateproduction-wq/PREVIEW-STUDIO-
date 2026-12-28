import { useEffect } from 'react';

export * from './StatusBarOrigine';

// Transmet au cadre du téléphone la couleur de barre d'état demandée par l'app : la dernière montée l'emporte.
let pile = [];

function publier() {
  const style = pile.length > 0 ? pile[pile.length - 1].style : 'auto';
  if (window.parent !== window) window.parent.postMessage({ type: 'luzzy:barre-etat', style: style ?? 'auto' }, window.location.origin);
}

export function StatusBar({ style }) {
  useEffect(() => {
    const entree = { style };
    pile.push(entree);
    publier();
    return () => {
      pile = pile.filter((element) => element !== entree);
      publier();
    };
  }, [style]);
  return null;
}
