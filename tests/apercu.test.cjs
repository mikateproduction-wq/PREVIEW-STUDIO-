/**
 * Tests de l'aperçu dans le vrai bundler Sandpack : chaque projet de tests/projets est importé en ZIP
 * dans le studio compilé (dist/), puis utilisé comme par un visiteur.
 * Lancement : npm run build:studio && npm test
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const JSZip = require('jszip');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const PORT = 4317;
const URL_STUDIO = `http://localhost:${PORT}/`;
const START_TIMEOUT = 120000;

let passed = 0;
let failed = 0;
let current = null;
function check(ok, name, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` :: ${detail}` : ''}`);
}

async function zipProject(name) {
  const base = path.join(__dirname, 'projets', name);
  const zip = new JSZip();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else zip.file(path.relative(base, full).split(path.sep).join('/'), fs.readFileSync(full));
    }
  };
  walk(base);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const ok = await fetch(URL_STUDIO).then((response) => response.ok).catch(() => false);
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Le serveur vite preview ne répond pas.');
}

async function openProject(browser, name, firstText, { blockTailwind = false, setup = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  if (process.env.APERCU_NPM_LOCAL) await require('./npm-local.cjs')(context);
  if (blockTailwind) await context.route('https://cdn.tailwindcss.com/**', (route) => route.abort());
  if (setup) await setup(context);
  const page = await context.newPage();
  const logs = [];
  page.on('console', (message) => logs.push(message.text()));
  page.on('pageerror', (error) => logs.push(error.message));
  await page.goto(URL_STUDIO, { waitUntil: 'domcontentloaded' });
  await page.locator('input[type="file"]').first().setInputFiles({
    name: `${name}.zip`,
    mimeType: 'application/zip',
    buffer: await zipProject(name),
  });
  const frame = page.frameLocator('iframe').first();
  await frame.getByText(firstText).first().waitFor({ timeout: START_TIMEOUT });
  check(true, `${name} : démarre`);
  current = { frame, logs };
  return {
    page,
    frame,
    context,
    shows: (text) => frame.getByText(text).first().waitFor({ timeout: 8000 }).then(() => true, () => false),
    tab: (label) => frame.getByRole('tab', { name: label }).click({ timeout: 8000 }),
    logged: async (text, timeout = 15000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (logs.some((line) => line.includes(text))) return true;
        await page.waitForTimeout(250);
      }
      return false;
    },
  };
}

const CASES = {
  btn: async (browser) => {
    const app = await openProject(browser, 'btn', 'BTN-TOUCHABLE');
    const buttons = { 'BTN-TOUCHABLE': 'TO', 'BTN-HIGHLIGHT': 'TH', 'BTN-PRESSABLE-FN': 'PRFN', 'BTN-TEXTE': 'TXT', 'BTN-NATIF': 'BTN', 'BTN-IMBRIQUE': 'NESTED' };
    for (const [label, expected] of Object.entries(buttons)) {
      await app.frame.getByText(label).first().click();
      check(await app.shows(new RegExp(`^DERNIER:${expected}$`)), `btn : ${label}`);
    }
    await app.frame.getByText('BTN-ROUTER').click();
    check(await app.shows('ECRAN-DEUX'), 'btn : router.push');
    await app.tab(/Boutons/);
    check(await app.shows('BTN-LINK'), 'btn : premier onglet');
    await app.tab(/Deux/);
    check(await app.shows('ECRAN-DEUX'), 'btn : dernier onglet cliquable');
    const width = await app.frame.locator('body').evaluate(() => window.innerWidth);
    check(width === 390, 'cadre mobile : 390 px de large', `${width} px`);
    const pageHeight = await app.page.evaluate(() => document.documentElement.scrollHeight);
    check(pageHeight <= 900, 'studio : aucun défilement de page', `${pageHeight} px`);
    return app;
  },
  init: async (browser) => {
    const app = await openProject(browser, 'init', 'ECRAN-SAIN');
    await app.tab(/InitKO/);
    check(await app.shows("Erreur dans l'écran"), "init : erreur d'initialisation isolée");
    await app.tab(/Autre/);
    check(await app.shows('ECRAN-AUTRE'), 'init : autres écrans utilisables');
    return app;
  },
  boom: async (browser) => {
    const app = await openProject(browser, 'boom', 'HOME-EXPO');
    await app.tab(/Erreur/);
    check(await app.shows("Erreur dans l'écran"), 'boom : erreur de rendu isolée');
    await app.tab(/Accueil/);
    check(await app.shows('HOME-EXPO'), "boom : navigation après l'erreur");
    return app;
  },
  rn: async (browser) => {
    const app = await openProject(browser, 'rn', 'HOME-SCREEN');
    await app.frame.getByText('GO-DETAIL').click();
    check(await app.shows('DETAIL 42'), 'rn : navigate avec paramètres');
    await app.frame.getByRole('button', { name: 'Retour' }).click();
    check(await app.shows('HOME-SCREEN'), 'rn : retour');
    return app;
  },
  rninit: async (browser) => {
    const app = await openProject(browser, 'rninit', 'RN-ACCUEIL');
    await app.tab(/Broken/);
    check(await app.shows("Erreur dans l'écran"), "rninit : erreur d'initialisation isolée");
    await app.tab(/Settings/);
    check(await app.shows('RN-REGLAGES'), 'rninit : export nommé et alias @/');
    return app;
  },
  guard: async (browser) => {
    const app = await openProject(browser, 'guard', 'ECRAN-LOGIN');
    return app;
  },
  rootboom: async (browser) => {
    const app = await openProject(browser, 'rootboom', 'ECRAN-INDEX');
    check(await app.logged('layout-ko'), 'rootboom : repli avec avertissement');
    return app;
  },
  hang: async (browser) => {
    const app = await openProject(browser, 'hang', 'ECRAN-INDEX');
    check(await app.logged('aucun Stack'), 'hang : repli avec avertissement');
    return app;
  },
  tw: async (browser) => {
    const app = await openProject(browser, 'tw', 'TW-0');
    const button = app.frame.locator('button').first();
    let color = '';
    for (let attempt = 0; attempt < 40 && color !== 'rgb(255, 0, 0)'; attempt += 1) {
      color = await button.evaluate((node) => getComputedStyle(node).backgroundColor);
      await app.page.waitForTimeout(250);
    }
    check(color === 'rgb(255, 0, 0)', 'tw : @apply et tailwind.config', color);
    check(!(await app.logged('pas pu être chargé', 12000)), 'tw : pas de fausse alerte');
    return app;
  },
  oauth: async (browser) => {
    const app = await openProject(browser, 'oauth', 'ECRAN-CONNEXION', {
      setup: (context) =>
        context.route('https://test.supabase.co/auth/v1/authorize**', (route) => {
          const target = new URL(route.request().url()).searchParams.get('redirect_to');
          return route.fulfill({ status: 302, headers: { location: `${target}#access_token=jeton-test` } });
        }),
    });
    check(await app.shows('ASSET 3 octets'), 'oauth : fichier 3D .bin embarqué');
    const insets = await app.frame.locator('body').evaluate(() => [window.innerWidth, window.innerHeight].join('x'));
    check(insets === '390x844', 'cadre : plein écran 390x844', insets);
    await app.frame.getByText('COMPTER').click();
    await app.page.getByRole('button', { name: /Afficher ou masquer/i }).click();
    await app.page.waitForTimeout(2500);
    check(await app.shows('TOTAL 1'), "studio : un clic dans la barre ne relance pas l'app");
    await app.frame.getByText('GOOGLE').click();
    check(await app.shows('CONNECTE jeton-test'), 'oauth : retour de connexion dans la route de rappel');
    await app.page.waitForTimeout(2500);
    check(await app.shows('CONNECTE jeton-test'), 'oauth : session conservée');
    return app;
  },
  'tw bloqué': async (browser) => {
    const app = await openProject(browser, 'tw', 'TW-0', { blockTailwind: true });
    check(await app.logged('pas pu être chargé'), 'tw : alerte si le CDN est bloqué');
    return app;
  },
};

async function main() {
  const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [vite, 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  let browser;
  try {
    await waitForServer();
    browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
    for (const [name, run] of Object.entries(CASES)) {
      current = null;
      try {
        const app = await run(browser);
        await app.context.close();
      } catch (error) {
        if (current) {
          const text = await current.frame.locator('body').innerText({ timeout: 3000 }).catch(() => '(illisible)');
          console.log(`  affiché : ${JSON.stringify(text.slice(0, 400))}`);
          console.log(`  console : ${JSON.stringify(current.logs.slice(-12).map((line) => line.slice(0, 200)))}`);
        }
        check(false, `${name} : interrompu`, error.message.split('\n')[0]);
      }
    }
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
  console.log(`\nBilan : ${passed} PASS / ${failed} FAIL`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
