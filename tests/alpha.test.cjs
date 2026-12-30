/** Test de l'alpha publiée : build avec des variables fictives, puis parcours d'un testeur. npm run test:alpha */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = 4318;
const ORIGIN = `http://localhost:${PORT}`;
const SUPABASE = 'https://alpha-test.supabase.co';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (payload) => `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
const USER = '11111111-1111-4111-8111-111111111111';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

let failed = 0;
let passed = 0;
function check(ok, name, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` :: ${detail}` : ''}`);
}

function build(url, key) {
  const env = { ...process.env, EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: key };
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts/construire-alpha.mjs')], { env, encoding: 'utf8' });
}

/** Mêmes règles que vercel.json : fichier s'il existe, sinon page de l'app ou page d'accueil. */
function serve() {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, ORIGIN).pathname);
    let file = path.join(DIST, pathname);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(DIST, /^\/app(\/|$)/.test(pathname) ? 'app/index.html' : 'index.html');
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(PORT, () => resolve(server)));
}

async function mockSupabase(context, calls) {
  await context.route(`${SUPABASE}/**`, (route) => {
    const url = new URL(route.request().url());
    calls.push({ path: url.pathname, redirect: url.searchParams.get('redirect_to') });
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (url.pathname === '/auth/v1/authorize') {
      const token = jwt({ sub: USER, email: 'test@example.com', exp: 2000000000, role: 'authenticated' });
      return route.fulfill({ status: 302, headers: { location: `${url.searchParams.get('redirect_to')}#access_token=${token}&refresh_token=jeton-de-test&expires_in=3600&token_type=bearer` } });
    }
    const body = url.pathname === '/auth/v1/user' ? { id: USER } : url.pathname.endsWith('/profiles') ? [{ id: USER, first_name: 'Test', last_name: 'Alpha', username: 'test', country: 'KE' }] : [];
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

async function main() {
  check(build(SUPABASE, jwt({ role: 'service_role' })).status !== 0, 'build : clé service_role refusée');
  check(build('', jwt({ role: 'anon' })).status !== 0, 'build : variable absente refusée');
  const result = build(SUPABASE, jwt({ role: 'anon' }));
  check(result.status === 0, 'build : variables publiques acceptées', result.stderr);

  const server = await serve();
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({
    args: ['--autoplay-policy=document-user-activation-required'], // règle réelle des navigateurs pour le son
    ...(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {}),
  });
  const shots = process.env.ALPHA_CAPTURES;
  try {
    const calls = [];
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await mockSupabase(context, calls);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const app = page.frameLocator('iframe[title="LUZZY AI"]');
    await page.goto(ORIGIN);
    await page.getByRole('button', { name: 'ENTER' }).waitFor();
    check((await page.locator('iframe').count()) === 0, "intro : l'app attend la fin du film");
    check((await page.locator('#intro').innerText()).trim() === 'ENTER', "intro : seulement le logo et le bouton ENTER à l'entrée");
    if (shots) await page.screenshot({ path: path.join(shots, 'intro-1.png') });
    await page.getByRole('button', { name: 'ENTER' }).click();
    await page.waitForFunction(() => document.getElementById('film').currentTime > 1.5, null, { timeout: 30000 });
    const film = await page.evaluate(() => { const v = document.getElementById('film'); return { src: v.currentSrc, w: v.videoWidth, h: v.videoHeight, d: v.duration, son: !v.muted && v.volume === 1 }; });
    check(film.src.startsWith('blob:') && film.w === 1920 && film.h === 1080 && film.d <= 60 && film.son, 'intro ordinateur : film horizontal lu avec le son', JSON.stringify(film));
    if (shots) await page.screenshot({ path: path.join(shots, 'intro-2.png') });
    await page.evaluate(() => document.getElementById('film').dispatchEvent(new Event('ended')));
    await page.locator('#intro').waitFor({ state: 'detached' });
    await page.waitForFunction(() => { const v = document.getElementById('film'); return /mikate-son/.test(v.currentSrc) && v.currentTime > 5; }, null, { timeout: 40000 });
    const mikate = await page.evaluate(async () => {
      const son = document.getElementById('film');
      const image = document.querySelector('iframe').contentDocument.querySelector('video');
      const piste = son.captureStream().getAudioTracks()[0];
      const contexte = new AudioContext();
      const mesure = contexte.createAnalyser();
      contexte.createMediaStreamSource(new MediaStream([piste])).connect(mesure);
      const ecart = Math.abs(son.currentTime - image.currentTime);
      let niveau = 0;
      for (let i = 0; i < 20; i += 1) {
        await new Promise((ok) => setTimeout(ok, 50));
        const valeurs = new Float32Array(mesure.fftSize);
        mesure.getFloatTimeDomainData(valeurs);
        niveau = Math.max(niveau, ...valeurs.map(Math.abs));
      }
      return { ecart, niveau, joue: !son.paused, muet: son.muted, double: !image.muted, contexte: contexte.state };
    });
    check(mikate.joue && !mikate.muet && !mikate.double && mikate.ecart < 0.55 && mikate.niveau > 0.01, 'vidéo MIKATÉ : son joué et calé sur l\'image', JSON.stringify(mikate));
    console.log('     ' + JSON.stringify(mikate));
    await app.getByText(/Google/).first().waitFor({ timeout: 60000 });
    check(true, 'ordinateur : écran de connexion affiché');
    const visible = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
    check(visible === '9:41', "ordinateur : rien d'autre que le téléphone", visible.slice(0, 120));
    if (shots) await page.screenshot({ path: path.join(shots, 'alpha-1.png') });

    await app.getByText(/Google/).first().click();
    await app.getByText('Test').first().waitFor({ timeout: 40000 });
    check(true, 'connexion : accueil personnalisé après Google');
    const authorize = calls.find((call) => call.path === '/auth/v1/authorize');
    check(authorize?.redirect === `${ORIGIN}/auth-callback`, 'connexion : adresse de retour', authorize?.redirect);
    check(!/access_token/.test(page.url()) && !page.frames().some((frame) => /access_token/.test(frame.url())), "connexion : jetons retirés de l'adresse");
    if (shots) await page.screenshot({ path: path.join(shots, 'alpha-2.png') });

    await app.getByRole('tab', { name: /Exerci/i }).first().click();
    await app.getByText(/Marche Rapide|Brisk|Walk/i).first().click({ timeout: 15000 });
    const viewer = app.locator('iframe').first();
    await viewer.waitFor({ timeout: 20000 });
    await viewer.scrollIntoViewIfNeeded();
    const hint = await app.getByText(/3D/).last().waitFor({ timeout: 30000 }).then(() => true, () => false);
    check(hint, 'exercice : animation 3D prête');
    await page.waitForTimeout(1500);
    if (shots) await page.screenshot({ path: path.join(shots, 'alpha-3.png') });
    await page.evaluate(() => localStorage.setItem('@fitness_theme', 'dark'));
    await page.reload();
    await page.getByRole('button', { name: 'ENTER' }).click();
    await page.waitForFunction(() => document.getElementById('film').currentTime > 0.5, null, { timeout: 30000 });
    await page.evaluate(() => document.getElementById('film').dispatchEvent(new Event('ended')));
    await app.getByText('Test').first().waitFor({ timeout: 40000 });
    await app.getByRole('tab').first().click({ timeout: 40000 }); // attend la fin de l'ouverture de LUZZY
    await page.waitForTimeout(1500);
    const luminosite = await app.getByRole('tab').first().evaluate((onglet) => {
      for (let element = onglet; element; element = element.parentElement) {
        const [r, v, b, alpha = 1] = (getComputedStyle(element).backgroundColor.match(/[\d.]+/g) || []).map(Number);
        if (alpha > 0.5 && r !== undefined) return (r + v + b) / 3;
      }
      return 255;
    });
    check(luminosite < 60, 'thème sombre appliqué et conservé', String(luminosite));
    if (shots) await page.screenshot({ path: path.join(shots, 'alpha-sombre.png') });
    check(errors.length === 0, 'aucune erreur de page', errors.slice(0, 3).join(' | '));
    await context.close();

    const phone = await browser.newContext({ viewport: { width: 393, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await mockSupabase(phone, []);
    const mobile = await phone.newPage();
    await mobile.goto(ORIGIN);
    await mobile.getByRole('button', { name: 'ENTER' }).tap();
    await mobile.waitForFunction(() => document.getElementById('film').currentTime > 1.5, null, { timeout: 30000 });
    check(await mobile.evaluate(() => { const v = document.getElementById('film'); return v.currentSrc.startsWith('blob:') && v.videoWidth === 1080 && v.videoHeight === 1920; }), 'intro mobile : film vertical');
    if (shots) await mobile.screenshot({ path: path.join(shots, 'intro-3.png') });
    check((await mobile.locator('#intro button:visible').count()) === 0, 'intro : aucun bouton pendant le film');
    await mobile.evaluate(() => document.getElementById('film').dispatchEvent(new Event('ended')));
    await mobile.locator('#intro').waitFor({ state: 'detached' });
    await mobile.frameLocator('iframe[title="LUZZY AI"]').getByText(/Google/).first().waitFor({ timeout: 60000 });
    const box = await mobile.locator('iframe').first().boundingBox();
    check(box.x === 0 && box.y === 0 && box.width === 393 && box.height === 800, 'mobile : plein écran', JSON.stringify(box));
    check((await mobile.locator('body').innerText()).trim() === '', 'mobile : aucun cadre ni barre');
    if (shots) await mobile.screenshot({ path: path.join(shots, 'alpha-4.png') });
    await mobile.reload();
    await mobile.getByRole('button', { name: 'ENTER' }).tap();
    await mobile.waitForFunction(() => document.getElementById('film').currentTime > 1.5, null, { timeout: 30000 });
    check(await mobile.evaluate(() => { const v = document.getElementById('film'); return v.currentSrc.startsWith('blob:') && !v.muted; }), 'rechargement : le film se rejoue avec le son');
    await mobile.evaluate(() => document.getElementById('film').dispatchEvent(new Event('ended')));
    await mobile.waitForFunction(() => { const v = document.getElementById('film'); return /mikate-son/.test(v.currentSrc) && v.currentTime > 3 && !v.paused && !v.muted; }, null, { timeout: 40000 });
    check(true, 'rechargement : son de la vidéo MIKATÉ joué');
    // Réseau coupé puis lent : le téléchargement reprend et le film se lance ensuite.
    let pannes = 0;
    await mobile.route('**/luzzy-intro-mobile-1080.mp4', async (route) => {
      if ((pannes += 1) === 1) return route.abort();
      await new Promise((ok) => setTimeout(ok, 3000));
      return route.continue();
    });
    await mobile.reload();
    await mobile.getByRole('button', { name: 'ENTER' }).tap();
    await mobile.waitForFunction(() => { const v = document.getElementById('film'); return v.currentSrc.startsWith('blob:') && v.currentTime > 1 && !v.muted; }, null, { timeout: 30000 });
    check(!(await mobile.locator('#seuil').isVisible()), 'réseau coupé puis lent : film repris et lu avec le son');
    // Son refusé par le navigateur : le film démarre quand même, le son revient au premier appui.
    await mobile.unroute('**/luzzy-intro-mobile-1080.mp4');
    await mobile.addInitScript(() => {
      const lire = HTMLMediaElement.prototype.play;
      let refus = true;
      HTMLMediaElement.prototype.play = function () {
        if (refus && !this.muted) { refus = false; return Promise.reject(new DOMException('refus', 'NotAllowedError')); }
        return lire.call(this);
      };
    });
    await mobile.reload();
    await mobile.getByRole('button', { name: 'ENTER' }).tap();
    await mobile.waitForFunction(() => document.getElementById('film').currentTime > 1 && document.getElementById('film').muted, null, { timeout: 30000 });
    await mobile.touchscreen.tap(196, 400);
    await mobile.waitForTimeout(400);
    check(await mobile.evaluate(() => { const v = document.getElementById('film'); return !v.muted && !v.paused; }), 'son refusé : film lancé, son rétabli au premier appui');
    await phone.close();
  } catch (error) {
    check(false, 'parcours interrompu', error.message.split('\n')[0]);
    if (shots) for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: path.join(shots, 'alpha-echec.png') });
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\nBilan : ${passed} PASS / ${failed} FAIL`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
