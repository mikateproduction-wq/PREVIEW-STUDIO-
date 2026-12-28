/** Build publié : LUZZY compilée (alpha/), avec les variables d'environnement du serveur de build, dans dist/. */
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLE_PROVISOIRE, URL_PROVISOIRE } from './provisoires.mjs';

function arreter(message) {
  console.error(`\nBuild arrêté : ${message}\n`);
  process.exit(1);
}

/** Valeur d'une variable, nettoyée des guillemets, espaces et retours à la ligne ajoutés par un copier-coller. */
function lire(nom) {
  const alias = [`EXPO_PUBLIC_${nom}`, `VITE_${nom}`, `NEXT_PUBLIC_${nom}`, nom];
  const trouve = alias.find((variable) => (process.env[variable] ?? '').trim());
  if (!trouve) arreter(`la variable EXPO_PUBLIC_${nom} est absente. Ajoutez-la pour l'environnement Production, puis redéployez.`);
  return process.env[trouve].replace(/\s+/g, '').replace(new RegExp(`^(?:${alias.join('|')})=`), '').replace(/^["']|["']$/g, '');
}

function lireUrl() {
  const valeur = lire('SUPABASE_URL');
  let url;
  try {
    url = new URL(/^https?:/.test(valeur) ? valeur : `https://${valeur}`);
  } catch {
    arreter("EXPO_PUBLIC_SUPABASE_URL n'est pas une adresse valide. Forme attendue : https://xxxx.supabase.co.");
  }
  if (url.protocol !== 'https:' || !url.hostname.includes('.')) arreter('EXPO_PUBLIC_SUPABASE_URL doit avoir la forme https://xxxx.supabase.co.');
  if (/(^|\.)supabase\.com$/.test(url.hostname)) arreter("EXPO_PUBLIC_SUPABASE_URL contient l'adresse du tableau de bord. Copiez « Project URL », de la forme https://xxxx.supabase.co.");
  return url.origin;
}

/** Cette clé est envoyée au navigateur : seule une clé publique est acceptée. */
function lireCle() {
  const valeur = lire('SUPABASE_ANON_KEY');
  if (/^sb_publishable_[\w-]+$/.test(valeur)) return valeur;
  let role = null;
  try {
    role = JSON.parse(Buffer.from(valeur.split('.')[1], 'base64url').toString('utf8')).role;
  } catch {
    role = null;
  }
  if (role !== 'anon' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(valeur)) {
    arreter("EXPO_PUBLIC_SUPABASE_ANON_KEY n'est pas une clé publique (anon ou sb_publishable_). Une clé service_role ou secrète ne doit jamais être publiée.");
  }
  return valeur;
}

const racine = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sortie = join(racine, 'dist');
const url = lireUrl();
const cle = lireCle();

rmSync(sortie, { recursive: true, force: true });
cpSync(join(racine, 'alpha'), sortie, { recursive: true });

let urls = 0;
let cles = 0;
function injecter(dossier) {
  for (const nom of readdirSync(dossier)) {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) injecter(chemin);
    else if (nom.endsWith('.js')) {
      const code = readFileSync(chemin, 'utf8');
      const morceaux = code.split(URL_PROVISOIRE);
      const resultat = morceaux.join(url).split(CLE_PROVISOIRE);
      urls += morceaux.length - 1;
      cles += resultat.length - 1;
      if (morceaux.length > 1 || resultat.length > 1) writeFileSync(chemin, resultat.join(cle));
    }
  }
}
injecter(join(sortie, 'app'));
if (urls === 0 || cles === 0) arreter("l'app compilée ne contient pas les emplacements des variables. Relancez scripts/compiler-luzzy.mjs.");
console.log('Alpha LUZZY prête dans dist/.');
