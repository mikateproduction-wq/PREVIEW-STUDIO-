// Facultatif (APERCU_NPM_LOCAL=1) : sert à Sandpack les paquets du registre npm quand ses serveurs sont inaccessibles.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '.cache-npm'); fs.mkdirSync(ROOT, { recursive: true });
const mem = {};
function install(name, version) {
  const dir = path.join(ROOT, (name + '@' + version).replace(/[^a-zA-Z0-9.@-]/g, '_'));
  if (!fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) {
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}');
    execFileSync('npm', ['i', name + '@' + version, '--legacy-peer-deps', '--ignore-scripts', '--no-audit', '--no-fund', '--silent'], { cwd: dir });
  }
  return dir;
}
function files(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) files(p, out); else out.push(p); } return out; }
function bundle(name, version) {
  const k = name + '@' + version; if (mem[k]) return mem[k];
  const nm = path.join(install(name, version), 'node_modules'); const contents = {}, dd = {};
  for (const f of files(nm)) {
    const rel = '/node_modules/' + path.relative(nm, f);
    if (rel.includes('/.bin/') || rel.includes('/.package-lock')) continue;
    const pj = /^\/node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/.exec(rel);
    if (pj) { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (pj[1] !== name) dd[pj[1]] = { semver: j.version, resolved: j.version, parents: [name], entries: [] }; }
    if (!/\.(js|cjs|mjs|json|css)$/.test(rel) || /\.min\.js$|\/umd\/|three\/(examples|src)\//.test(rel) || fs.statSync(f).size > 3e6) continue;
    contents[rel] = { content: fs.readFileSync(f, 'utf8') };
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(nm, name, 'package.json'), 'utf8'));
  return (mem[k] = JSON.stringify({ contents, dependency: { name, version }, peerDependencies: pkg.peerDependencies || {}, dependencyDependencies: dd, dependencyAliases: {} }));
}
const split = (s) => { const i = s.lastIndexOf('@'); return [s.slice(0, i), s.slice(i + 1)]; };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
module.exports = async function (ctx) {
  const wrap = (fn) => async (route) => {
    try { const body = await fn(new URL(route.request().url())); await route.fulfill({ status: body === null ? 404 : 200, headers: cors, contentType: 'application/json', body: body || '' }); }
    catch (e) { console.log('PK', route.request().url().slice(0, 120), e.message.slice(0, 160)); await route.fulfill({ status: 500, headers: cors, body: '' }); }
  };
  await ctx.route('https://prod-packager-packages.codesandbox.io/**', wrap((u) => { const s = decodeURIComponent(u.pathname).replace('/v2/packages/', '').replace(/\.json$/, ''); const i = s.lastIndexOf('/'); return bundle(s.slice(0, i), s.slice(i + 1)); }));
  await ctx.route('https://unpkg.com/**', wrap((u) => {
    const m = /^\/((?:@[^/]+\/)?[^@/]+)(?:@([^/]+))?\/?(.*)$/.exec(decodeURIComponent(u.pathname)); const nm = path.join(install(m[1], m[2] || 'latest'), 'node_modules', m[1]);
    const f = path.join(nm, m[3] || 'package.json'); if (u.search.includes('meta')) return JSON.stringify({ files: files(nm).map((x) => ({ path: '/' + path.relative(nm, x), type: 'file' })) });
    return fs.existsSync(f) && fs.statSync(f).isFile() ? fs.readFileSync(f, 'utf8') : null; }));
  await ctx.route('https://cdn.jsdelivr.net/npm/**', wrap((u) => { const m = /^\/npm\/((?:@[^/]+\/)?[^@/]+)@([^/]+)\/(.*)$/.exec(decodeURIComponent(u.pathname)); const f = path.join(install(m[1], m[2]), 'node_modules', m[1], m[3]); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; }));
  await ctx.route('https://data.jsdelivr.com/**', wrap((u) => {
    const s = decodeURIComponent(u.pathname).replace('/v1/package/npm/', '').replace(/\/flat$/, ''); const at = s.lastIndexOf('@');
    if (at <= 0) return execFileSync('npm', ['view', s, 'versions', 'dist-tags', '--json']).toString().replace('"dist-tags"', '"tags"');
    const [n, v] = split(s); const nm = path.join(install(n, v), 'node_modules', n); return JSON.stringify({ files: files(nm).map((x) => ({ name: '/' + path.relative(nm, x), size: 1 })) }); }));
};
