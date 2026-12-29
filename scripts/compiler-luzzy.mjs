/**
 * Compile LUZZY AI pour l'alpha web, à relancer à chaque mise à jour de l'app :
 *   node scripts/compiler-luzzy.mjs /chemin/vers/LUZZY-AI-SPORTS-AND-FITNESS-
 *
 * Le dépôt LUZZY n'est pas modifié : tout se passe dans une copie temporaire. Le résultat (code compilé et
 * minifié, sans clé ni code source) est écrit dans alpha/app. Prérequis : git et bun.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLE_PROVISOIRE, URL_PROVISOIRE } from './provisoires.mjs';

const racine = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const depot = process.argv[2] && resolve(process.argv[2]);
if (!depot) {
  console.error('Usage : node scripts/compiler-luzzy.mjs <dossier du dépôt LUZZY>');
  process.exit(1);
}

const travail = mkdtempSync(join(tmpdir(), 'luzzy-alpha-'));
const app = join(travail, 'expo');
const lancer = (commande, args, options = {}) => execFileSync(commande, args, { cwd: app, stdio: 'inherit', ...options });

/** Remplacement exact : si LUZZY a changé à cet endroit, la compilation s'arrête au lieu de publier une app cassée. */
function adapter(fichier, remplacements) {
  const chemin = join(app, fichier);
  let code = readFileSync(chemin, 'utf8');
  for (const [avant, apres] of remplacements) {
    if (code.split(avant).length !== 2) throw new Error(`${fichier} a changé, adaptation à revoir : ${avant.slice(0, 80)}`);
    code = code.replace(avant, () => apres);
  }
  writeFileSync(chemin, code);
}

const RETOUR_CONNEXION = '/[#&?](access_token|error)=/.test(window.location.href)';

try {
  const archive = execFileSync('git', ['-C', depot, 'archive', 'HEAD', 'expo'], { maxBuffer: 512 * 1024 * 1024 });
  execFileSync('tar', ['x', '-C', travail], { input: archive });

  const config = JSON.parse(readFileSync(join(app, 'app.json'), 'utf8'));
  config.expo.experiments = { ...config.expo.experiments, baseUrl: '/app' };
  writeFileSync(join(app, 'app.json'), JSON.stringify(config, null, 2));

  // Connexion Google : elle quitte le cadre du téléphone, puis Supabase revient sur /auth-callback.
  adapter('lib/authSession.ts', [
    [
      'const redirectTo = Linking.createURL(AUTH_CALLBACK_PATH);',
      "const redirectTo = Platform.OS === 'web' ? `${window.location.origin}/${AUTH_CALLBACK_PATH}` : Linking.createURL(AUTH_CALLBACK_PATH);",
    ],
    ['window.location.assign(authUrl);', '(window.top ?? window).location.assign(authUrl);'],
  ]);
  // Au retour, la session est enregistrée avant sa première lecture : l'app démarre connectée.
  adapter('contexts/AuthContext.tsx', [
    ['signInWithGoogle, signOutSupabase }', 'signInWithGoogle, signOutSupabase, storeSessionFromUrl }'],
    [
      '    const token = await getAccessToken();\n    const userId = token ?',
      `    if (${RETOUR_CONNEXION}) {
      const retour = window.location.href;
      window.history.replaceState(null, '', window.location.pathname);
      const resultat = await storeSessionFromUrl(retour);
      if (!resultat.ok && resultat.reason === 'banned') {
        handleBanned();
        return;
      }
    }
    const token = await getAccessToken();
    const userId = token ?`,
    ],
  ]);
  // L'intro ne se rejoue pas au retour de la connexion.
  adapter('app/_layout.tsx', [
    ['useState<AppPhase>("intro")', `useState<AppPhase>(() => (${RETOUR_CONNEXION} ? "loading" : "intro"))`],
  ]);
  // Le navigateur n'autorise le son que sur un élément lancé par un geste. Après le bouton ENTER, la page
  // d'accueil possède cet élément : elle joue le son de la vidéo, calé sur l'image. Sans geste (rechargement),
  // la vidéo démarre en muet et le son revient au premier appui.
  adapter('components/IntroVideoOverlay.tsx', [
    [
      'p.muted = false;',
      `const sonAccueil = (window.parent as unknown as { luzzySon?: (instant: number) => void }).luzzySon;
    p.muted = Boolean(sonAccueil) || !navigator.userActivation?.hasBeenActive;
    if (p.muted && !sonAccueil) window.addEventListener('click', () => { p.muted = false; }, { once: true, capture: true });`,
    ],
    [
      'if (currentTime > 0) reveal();',
      `if (currentTime > 0) {
          reveal();
          (window.parent as unknown as { luzzySon?: (instant: number) => void }).luzzySon?.(currentTime);
        }`,
    ],
  ]);
  // copyfile : les fichiers adaptés plus bas ne doivent pas être liés au cache de bun.
  lancer('bun', ['install', '--frozen-lockfile', '--production', '--ignore-scripts', '--backend=copyfile']);

  // Encoche et barre d'accueil : mesures fournies par le cadre (voir le script ajouté à la page plus bas).
  // Encoche et barre d'accueil : Expo Router n'en connaît pas sur le web, le cadre du téléphone en a.
  adapter('node_modules/expo-router/build/SafeAreaProvider.js', [
    [
      'const ZERO_INSETS = Object.freeze({\n    top: 0,\n    right: 0,\n    bottom: 0,',
      "const DANS_LE_CADRE = typeof window !== 'undefined' && window.name === 'cadre-telephone';\nconst ZERO_INSETS = Object.freeze({\n    top: DANS_LE_CADRE ? 47 : 0,\n    right: 0,\n    bottom: DANS_LE_CADRE ? 34 : 0,",
    ],
  ]);
  // Barre d'état : la bibliothèque est conservée, seul le composant transmet en plus sa couleur au cadre.
  const barre = join(app, 'node_modules/expo-status-bar/build');
  renameSync(join(barre, 'StatusBar.js'), join(barre, 'StatusBarOrigine.js'));
  cpSync(join(racine, 'scripts/barre-etat.web.js'), join(barre, 'StatusBar.js'));
  rmSync(join(barre, 'StatusBar.web.js'), { force: true });

  lancer('npx', ['expo', 'export', '-p', 'web', '--clear', '--output-dir', join(travail, 'web')], {
    env: {
      ...process.env,
      CI: '1',
      EXPO_NO_TELEMETRY: '1',
      EXPO_PUBLIC_SUPABASE_URL: URL_PROVISOIRE,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: CLE_PROVISOIRE,
    },
  });

  const page = join(travail, 'web/index.html');
  const html = readFileSync(page, 'utf8')
    .replace('<html lang="en">', '<html lang="fr">')
    .replace(/<!--[\s\S]*?-->\s*/g, '');
  writeFileSync(page, html);
  rmSync(join(travail, 'web/metadata.json'), { force: true });

  // Git et les hébergeurs ignorent les dossiers node_modules : les images des bibliothèques sont déplacées.
  const images = join(travail, 'web/assets/node_modules');
  if (existsSync(images)) {
    renameSync(images, join(travail, 'web/assets/bibliotheques'));
    const scripts = join(travail, 'web/_expo/static/js/web');
    for (const nom of readdirSync(scripts)) {
      const code = readFileSync(join(scripts, nom), 'utf8');
      writeFileSync(join(scripts, nom), code.replaceAll('/assets/node_modules/', '/assets/bibliotheques/'));
    }
  }

  const sortie = join(racine, 'alpha/app');
  rmSync(sortie, { recursive: true, force: true });
  cpSync(join(travail, 'web'), sortie, { recursive: true });
  console.log(`LUZZY compilée dans ${sortie}`);
} finally {
  rmSync(travail, { recursive: true, force: true });
}
