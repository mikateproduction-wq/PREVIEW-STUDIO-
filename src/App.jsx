import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  SandpackProvider,
  SandpackPreview,
  SandpackConsole,
  SandpackFileExplorer,
  SandpackCodeEditor,
} from '@codesandbox/sandpack-react';
import {
  Github,
  Upload,
  Smartphone,
  Tablet,
  Monitor,
  PanelLeft,
  Code2,
  Eye,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  X,
  FileArchive,
  Rocket,
  Terminal,
  Link2,
  KeyRound,
  Trash2,
  RotateCw,
} from 'lucide-react';

/* ============================================================================
 * Constantes
 * ========================================================================== */

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 600;
const MAX_ZIP_BYTES = 100 * 1024 * 1024;
const MAX_TEXT_BYTES = 40 * 1024 * 1024;
const FETCH_CONCURRENCY = 8;

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', '.expo', 'dist', 'build', '.next', 'coverage',
  '.turbo', '.vercel', '.cache', '__MACOSX',
  // Dossiers natifs ou serveur d'un monorepo : jamais nécessaires à l'aperçu web.
  'backend', 'server', 'android', 'ios', 'supabase',
]);

const IGNORED_FILE_PATTERN = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|app\.json|eas\.json|metro\.config\.js|babel\.config\.js|\.babelrc|tsconfig[^/]*\.json|vite\.config\.[cm]?[jt]s|next\.config\.[cm]?[jt]s|postcss\.config\.[cm]?js|index\.html|\.env[^/]*|\.gitignore|README\.md)$/i;

const TEXT_FILE_PATTERN = /\.(jsx?|tsx?|mjs|cjs|json|css|html|md|txt)$/i;
// Assets du projet transmis en Data URL : images, polices, médias, modèles 3D et pages HTML embarquées (lecteurs WebView).
const BINARY_ASSET_PATTERN = /\.(png|jpe?g|webp|gif|svg|ttf|otf|woff2?|mp4|webm|m4a|mp3|wav|bin|glb|gltf|fbx|obj|hdr|ktx2)$|(^|\/)assets\/.*\.html$/i;
const FONT_FILE_PATTERN = /\.(ttf|otf|woff2?)$/i;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_FONT_BYTES = 4 * 1024 * 1024;
const MODEL_FILE_PATTERN = /\.(bin|glb|gltf|fbx|obj|hdr|ktx2)$/i;
const MAX_MODEL_BYTES = 8 * 1024 * 1024;
const MEDIA_FILE_PATTERN = /\.(mp4|webm|m4a|mp3|wav)$/i;
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;
const MAX_ASSETS = 400;
const TOTAL_ASSET_BYTES = 24 * 1024 * 1024;

const ENTRY_CANDIDATES = [
  'src/App.tsx', 'src/App.jsx', 'src/App.ts', 'src/App.js',
  'App.tsx', 'App.jsx', 'App.ts', 'App.js',
  'src/app/page.tsx', 'src/app/page.jsx', 'app/page.tsx', 'app/page.jsx',
];

const MAIN_CANDIDATES = [
  'src/main.tsx', 'src/main.jsx', 'src/main.js',
  'src/index.tsx', 'src/index.jsx', 'src/index.js',
  'index.tsx', 'index.jsx', 'index.js',
];

const ROOT_INDEX_FILES = ['index.js', 'index.jsx', 'index.ts', 'index.tsx'];

// Point d'entrée d'Expo Router (aperçu sans navigation).
const ROUTER_INDEX_CANDIDATES = ['app/index.tsx', 'app/index.jsx', 'app/index.ts', 'app/index.js'];

// Ordre de chargement : les fichiers les plus utiles partent en premier si la limite est atteinte.
const PRIORITY_RULES = [
  [0, /(^|\/)package\.json$/],
  [1, /(^|\/)App\.[jt]sx?$/],
  [2, /(^|\/)(src|app)\//],
  [3, /(^|\/)(expo|frontend|web)\//],
];

// Dépendances qui identifient une application front (racine ou sous-dossier).
const APP_ROOT_FRAMEWORKS = ['expo', 'expo-router', 'react-native', 'react', 'vite'];

const CSS_CANDIDATES = [
  'src/index.css', 'src/globals.css', 'src/styles.css',
  'styles/globals.css', 'app/globals.css', 'src/app/globals.css', 'index.css',
];

const SKIPPED_DEPENDENCIES = new Set([
  'react', 'react-dom', 'react-native', 'react-native-web', 'next', 'vite',
  'typescript', 'tailwindcss', 'postcss', 'autoprefixer',
  // Librairies UI Expo / React Native remplacées par des mocks web (voir VIRTUAL_MODULES).
  'react-native-safe-area-context', 'react-native-screens', 'react-native-reanimated',
  'react-native-svg', 'expo-linear-gradient', 'expo-blur', 'expo-haptics', 'expo-status-bar',
  'expo-constants', '@expo/vector-icons', 'lucide-react-native',
]);

// Outils de build et cœur React : ignorés sans avertissement (ils ne sont pas des fonctionnalités perdues).
const SILENT_SKIPPED_DEPENDENCIES = new Set(['react', 'react-dom', 'react-native-web', 'react-native', 'react-native-screens', 'expo', 'next', 'vite', 'typescript', 'tailwindcss', 'postcss', 'autoprefixer']);
const SKIPPED_DEPENDENCY_PATTERN = /^(@react-navigation\/|@types\/|@vitejs\/|@expo\/|@expo-google-fonts\/|@react-native-|@tensorflow\/|@tensorflow-models\/|@revenuecat\/|expo(-|$)|react-native-[a-z0-9-]+$)/;

const UNSUPPORTED_VERSION_PATTERN = /^(file:|link:|workspace:|git|github:|https?:)/;

const DEVICES = {
  mobile: { label: 'Mobile · iPhone 390×844', icon: Smartphone },
  tablet: { label: 'Tablette · 820×1180', icon: Tablet },
  desktop: { label: 'Desktop plein écran', icon: Monitor },
};

const ENV_STORAGE_KEY = 'preview-studio:env';
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/* ============================================================================
 * Erreurs
 * ========================================================================== */

class ImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

/* ============================================================================
 * Filtrage et utilitaires
 * ========================================================================== */

const TEST_FILE_PATTERN = /\.(test|spec)\.[jt]sx?$|(^|\/)eslint\.config\.[cm]?js$/i;

function isIgnoredPath(path) {
  if (path.split('/').some((segment) => IGNORED_SEGMENTS.has(segment))) return true;
  if (IGNORED_FILE_PATTERN.test(path) || TEST_FILE_PATTERN.test(path)) return true;
  // Fichiers texte, images et polices (ttf, otf, woff) conservés ; vidéos et autres binaires ignorés.
  return !TEXT_FILE_PATTERN.test(path) && !BINARY_ASSET_PATTERN.test(path);
}

/**
 * Analyse un bloc de type .env (KEY=VALUE, commentaires "#", préfixe "export" toléré).
 * Retourne les variables valides et la liste des lignes rejetées.
 */
/** Position du guillemet fermant (ignore les guillemets échappés \" en mode double). */
function findClosingQuote(body, quote) {
  for (let i = 0; i < body.length; i++) {
    if (quote === '"' && body[i] === '\\') {
      i++;
      continue;
    }
    if (body[i] === quote) return i;
  }
  return -1;
}

/** Décode les échappements d'une valeur entre guillemets doubles. */
function unescapeDoubleQuoted(body) {
  const escapes = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };
  return body.replace(/\\([nrt"\\])/g, (match, char) => escapes[char]);
}

/**
 * Analyse un bloc de type .env : KEY=VALUE, commentaires "#", préfixe "export" toléré,
 * valeurs entre guillemets pouvant s'étendre sur plusieurs lignes et contenir \n.
 * Retourne les variables valides et la liste des lignes rejetées.
 */
function parseEnvText(text) {
  const vars = {};
  const errors = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) {
      errors.push(`Ligne ${i + 1} ignorée : format attendu KEY=VALUE`);
      continue;
    }
    const key = line.slice(0, separator).trim();
    if (!ENV_KEY_PATTERN.test(key)) {
      errors.push(`Ligne ${i + 1} ignorée : nom de variable invalide (« ${key} »)`);
      continue;
    }
    const raw = line.slice(separator + 1).trim();
    const quote = raw[0];
    if (quote === '"' || quote === "'") {
      // Valeur entre guillemets : on accumule les lignes jusqu'au guillemet fermant.
      let body = raw.slice(1);
      let last = i;
      let end = findClosingQuote(body, quote);
      while (end === -1 && last + 1 < lines.length) {
        last += 1;
        body += `\n${lines[last]}`;
        end = findClosingQuote(body, quote);
      }
      if (end === -1) {
        errors.push(`Ligne ${i + 1} ignorée : guillemet non fermé pour ${key}`);
        continue;
      }
      vars[key] = quote === '"' ? unescapeDoubleQuoted(body.slice(0, end)) : body.slice(0, end);
      i = last;
    } else {
      // Valeur non entourée de guillemets : commentaire en fin de ligne (« # ») retiré.
      vars[key] = raw.replace(/\s+#.*$/, '').trim();
    }
  }
  return { vars, errors };
}

/** Sérialise les variables en .env sûr : valeurs toujours entre guillemets, sauts de ligne échappés. */
function serializeEnv(vars) {
  return Object.entries(vars)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join('\n')
    .concat('\n');
}

function loadStoredEnv() {
  try {
    return window.localStorage.getItem(ENV_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Retourne false si le stockage est indisponible (mode privé, quota dépassé) : l'appelant doit le signaler. */
function saveStoredEnv(text) {
  try {
    if (text.trim()) window.localStorage.setItem(ENV_STORAGE_KEY, text);
    else window.localStorage.removeItem(ENV_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remplace les accès process.env.X et import.meta.env.X par leur valeur littérale.
 * Les valeurs sont sérialisées en JSON pour rester sûres dans le code généré.
 */
function injectEnv(code, envVars) {
  let output = code;
  for (const [key, value] of Object.entries(envVars)) {
    const literal = JSON.stringify(value);
    // Échappe les caractères spéciaux regex (la clé est validée par ENV_KEY_PATTERN, mais restons défensifs).
    const name = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Frontière de mot : FOO ne doit jamais toucher process.env.FOO_BAR.
    // Fonction de remplacement : évite l'interprétation des $& ou $1 présents dans la valeur.
    output = output.replace(new RegExp(`(?:process\\.env|import\\.meta\\.env)\\.${name}(?![\\w$])`, 'g'), () => literal);
    // Notation crochets : process.env["FOO"] ou process.env['FOO'].
    output = output.replace(new RegExp(`process\\.env\\[\\s*(['"\`])${name}\\1\\s*\\]`, 'g'), () => literal);
  }
  return output;
}

const EXPO_ROUTER_MOCK_FILE = '__expo_router.js';

// Mock léger d'expo-router : évite les erreurs de compilation Sandpack sur les écrans Expo Router.
// La navigation est simulée (aucune route réelle), ce qui suffit pour prévisualiser l'interface.
const EXPO_ROUTER_MOCK = `import React from 'react';
import { BelowHeader, EdgeSpacer } from './__safe_area.js';

/*
 * Navigation simulée d'expo-router : historique, onglets, paramètres dynamiques et en-têtes.
 * Les écrans et les layouts sont fournis par PreviewRouterShell, généré par le studio à partir de app/.
 */
var table = null;
var history = [];
var index = -1;
var listeners = new Set();

var OutletContext = React.createContext(null);
var LayoutContext = React.createContext({ dir: '', stack: null });
var ScreenContext = React.createContext(null);

var HEADER_STYLE = {
  display: 'flex',
  alignItems: 'center',
  height: 44,
  minHeight: 44,
  padding: '0 12px',
  background: '#ffffff',
  borderBottom: '1px solid rgba(0,0,0,0.08)',
  color: '#000000',
  flexShrink: 0,
  position: 'relative',
  zIndex: 1,
  fontFamily: 'system-ui, sans-serif',
};

function noop() {}

function emit() {
  listeners.forEach(function (listener) {
    listener();
  });
}

function subscribe(listener) {
  listeners.add(listener);
  return function () {
    listeners.delete(listener);
  };
}

function getEntry() {
  return index < 0 ? null : history[index];
}

function isGroupSegment(segment) {
  return segment.charAt(0) === '(' && segment.charAt(segment.length - 1) === ')';
}

function normalizePath(path) {
  var parts = String(path || '/')
    .split('/')
    .filter(function (part) {
      return part.length > 0 && !isGroupSegment(part);
    });
  return '/' + parts.join('/');
}

function decodeSafe(text) {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
}

function parseQuery(query) {
  var out = {};
  String(query || '')
    .split('&')
    .forEach(function (pair) {
      if (!pair) return;
      var eq = pair.indexOf('=');
      var key = decodeSafe(eq >= 0 ? pair.slice(0, eq) : pair);
      if (key) out[key] = eq >= 0 ? decodeSafe(pair.slice(eq + 1)) : '';
    });
  return out;
}

function encodeQuery(params) {
  return Object.keys(params)
    .filter(function (key) {
      return params[key] !== undefined && params[key] !== null;
    })
    .map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]));
    })
    .join('&');
}

function parseHref(input) {
  if (input && typeof input === 'object') {
    var params = Object.assign({}, input.params || {});
    var segments = String(input.pathname || '/')
      .split('/')
      .map(function (segment) {
        if (segment.charAt(0) !== '[' || segment.charAt(segment.length - 1) !== ']') return segment;
        var name = segment.slice(1, -1).replace('...', '');
        if (params[name] === undefined) return segment;
        var value = String(params[name]);
        delete params[name];
        return value;
      });
    return { path: segments.join('/') || '/', query: encodeQuery(params) };
  }
  var text = String(input || '/');
  var hash = text.indexOf('#');
  if (hash >= 0) text = text.slice(0, hash);
  var question = text.indexOf('?');
  if (question >= 0) return { path: text.slice(0, question), query: text.slice(question + 1) };
  return { path: text, query: '' };
}

function matchRoute(path) {
  var parts = normalizePath(path)
    .split('/')
    .filter(function (part) {
      return part.length > 0;
    });
  var best = null;
  table.routes.forEach(function (route) {
    var params = {};
    var position = 0;
    var dynamic = 0;
    var ok = true;
    for (var p = 0; p < route.pattern.length && ok; p++) {
      var seg = route.pattern[p];
      if (seg.t === 'cat') {
        var rest = parts.slice(position);
        if (rest.length === 0 && !seg.opt) {
          ok = false;
          break;
        }
        params[seg.n] = rest.map(decodeSafe).join('/');
        dynamic += 1;
        position = parts.length;
        break;
      }
      if (position >= parts.length) {
        ok = false;
        break;
      }
      if (seg.t === 'dyn') {
        params[seg.n] = decodeSafe(parts[position]);
        dynamic += 1;
      } else if (parts[position] !== seg.v) {
        ok = false;
        break;
      }
      position += 1;
    }
    if (!ok || position !== parts.length) return;
    var score = dynamic * 1000 - route.pattern.length;
    if (!best || score < best.score) best = { route: route, params: params, score: score };
  });
  return best;
}

function resolveEntry(entry) {
  var path = entry ? entry.path : '/';
  var query = entry ? entry.query : '';
  var match = table ? matchRoute(path) : null;
  return {
    path: normalizePath(path),
    route: match ? match.route : null,
    params: Object.assign(parseQuery(query), match ? match.params : {}),
  };
}

function useStoreEntry() {
  if (typeof React.useSyncExternalStore === 'function') {
    return React.useSyncExternalStore(subscribe, getEntry, getEntry);
  }
  var state = React.useState(getEntry);
  React.useEffect(function () {
    return subscribe(function () {
      state[1](getEntry());
    });
  }, []);
  return state[0];
}

function useLocation() {
  var entry = useStoreEntry();
  return React.useMemo(
    function () {
      return resolveEntry(entry);
    },
    [entry],
  );
}

function navigate(input, mode) {
  if (!table) return;
  var parsed = parseHref(input);
  var next = { path: normalizePath(parsed.path), query: parsed.query };
  var current = getEntry();
  if (current && current.path === next.path && current.query === next.query) return;
  if (mode === 'replace' && index >= 0) {
    history = history.slice();
    history[index] = next;
  } else {
    history = history.slice(0, index + 1).concat([next]);
    index = history.length - 1;
  }
  emit();
}

function goBack() {
  if (index > 0) {
    index -= 1;
    emit();
  }
}

/* Retour de connexion : le studio renvoie l'adresse de rappel, le routeur ouvre la route correspondante. */
globalThis.__previewRouterReplace = function (path) {
  navigate(path || table.initial, 'replace');
};

/* Thèmes de navigation, réexportés par expo-router depuis React Navigation. */
var THEME_FONTS = {
  regular: { fontFamily: 'system-ui', fontWeight: '400' }, medium: { fontFamily: 'system-ui', fontWeight: '500' },
  bold: { fontFamily: 'system-ui', fontWeight: '600' }, heavy: { fontFamily: 'system-ui', fontWeight: '700' },
};
export const DefaultTheme = { dark: false, colors: { primary: 'rgb(0, 122, 255)', background: 'rgb(242, 242, 242)', card: 'rgb(255, 255, 255)', text: 'rgb(28, 28, 30)', border: 'rgb(216, 216, 216)', notification: 'rgb(255, 59, 48)' }, fonts: THEME_FONTS };
export const DarkTheme = { dark: true, colors: { primary: 'rgb(10, 132, 255)', background: 'rgb(1, 1, 1)', card: 'rgb(18, 18, 18)', text: 'rgb(229, 229, 231)', border: 'rgb(39, 39, 41)', notification: 'rgb(255, 69, 58)' }, fonts: THEME_FONTS };
var ThemeContext = React.createContext(DefaultTheme);

export function ThemeProvider(props) {
  return React.createElement(ThemeContext.Provider, { value: props.value || DefaultTheme }, props.children);
}

export function useTheme() {
  return React.useContext(ThemeContext);
}

export function configurePreviewRouter(config) {
  var rawLayouts = config.layouts || {};
  var layouts = {};
  Object.keys(rawLayouts).forEach(function (dir) {
    var layout = rawLayouts[dir];
    layouts[dir] = layout.load
      ? Object.assign({}, layout, { component: lazyModule(layout.load, dir + '/_layout') })
      : layout;
  });
  table = {
    initial: normalizePath(config.initial || '/'),
    routes: (config.routes || []).map(function (route) {
      return route.load ? Object.assign({}, route, { component: lazyModule(route.load, route.key) }) : route;
    }),
    layouts: layouts,
    rootStack: config.rootStack || {},
    rootLayout: config.rootLayout ? lazyModule(config.rootLayout, '_layout') : null,
  };
  history = [{ path: table.initial, query: '' }];
  index = 0;
  emit();
}

export const router = {
  push: function (href) {
    navigate(href, 'push');
  },
  navigate: function (href) {
    navigate(href, 'push');
  },
  replace: function (href) {
    navigate(href, 'replace');
  },
  dismissTo: function (href) {
    navigate(href, 'replace');
  },
  back: goBack,
  dismiss: goBack,
  canGoBack: function () {
    return index > 0;
  },
  canDismiss: function () {
    return index > 0;
  },
  dismissAll: function () {
    if (table) configurePreviewRouter(table);
  },
  setParams: function (params) {
    var current = getEntry();
    if (!current) return;
    var merged = Object.assign(parseQuery(current.query), params || {});
    navigate({ pathname: current.path, params: merged }, 'replace');
  },
  prefetch: function () {
    return Promise.resolve();
  },
  reload: noop,
  setOptions: noop,
  isReady: function () {
    return true;
  },
};

export function useRouter() {
  return router;
}

export function useLocalSearchParams() {
  var ctx = React.useContext(ScreenContext);
  return ctx ? ctx.params : {};
}

export function useGlobalSearchParams() {
  return useLocalSearchParams();
}

export function useSegments() {
  var ctx = React.useContext(ScreenContext);
  return ctx && ctx.route ? ctx.route.key.split('/') : [];
}

export function usePathname() {
  var ctx = React.useContext(ScreenContext);
  return ctx ? ctx.path : '/';
}

export function useRootNavigationState() {
  return { key: 'preview', index: 0, routes: [], routeNames: [], stale: false, type: 'stack' };
}

export function useNavigation() {
  return {
    setOptions: noop,
    setParams: function (params) {
      router.setParams(params);
    },
    navigate: function (href) {
      navigate(href, 'push');
    },
    push: function (href) {
      navigate(href, 'push');
    },
    replace: function (href) {
      navigate(href, 'replace');
    },
    goBack: goBack,
    canGoBack: function () {
      return index > 0;
    },
    dispatch: noop,
    isFocused: function () {
      return true;
    },
    getParent: function () {
      return undefined;
    },
    getState: function () {
      return { routes: [], index: 0 };
    },
    addListener: function () {
      return noop;
    },
    removeListener: noop,
    reset: noop,
  };
}

export function useIsFocused() {
  return true;
}

export function useFocusEffect(effect) {
  React.useEffect(
    function () {
      var cleanup = effect();
      return typeof cleanup === 'function' ? cleanup : undefined;
    },
    [effect],
  );
}

export const Link = React.forwardRef(function Link(props, ref) {
  var href = props.href;
  var children = props.children;
  var replace = props.replace;
  var target = typeof href === 'string' ? href : href && href.pathname ? String(href.pathname) : '/';
  function activate(event, own) {
    if (typeof own === 'function') own(event);
    if (event && event.defaultPrevented) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    navigate(href, replace ? 'replace' : 'push');
  }
  if (props.asChild && React.isValidElement(children)) {
    var childProps = children.props || {};
    return React.cloneElement(children, {
      onPress: function (event) {
        activate(event, childProps.onPress);
      },
      onClick: function (event) {
        activate(event, childProps.onClick);
      },
    });
  }
  return React.createElement(
    'a',
    {
      href: target,
      ref: ref,
      style: { color: 'inherit', textDecoration: 'none' },
      onClick: function (event) {
        activate(event, props.onClick);
      },
    },
    children,
  );
});

export function Redirect(props) {
  var href = props.href;
  React.useEffect(
    function () {
      navigate(href, 'replace');
    },
    [JSON.stringify(href)],
  );
  return null;
}

function screenConfigFor(config, route, dir) {
  if (!config || !config.screens || !route) return {};
  var rel = dir && route.key.indexOf(dir + '/') === 0 ? route.key.slice(dir.length + 1) : route.key;
  var parts = rel.split('/');
  for (var n = parts.length; n >= 1; n--) {
    var name = parts.slice(0, n).join('/');
    if (config.screens[name]) return config.screens[name];
  }
  return {};
}

function lastSegment(route) {
  if (!route) return '';
  var parts = route.key.split('/');
  return parts[parts.length - 1];
}

function capitalize(text) {
  var value = String(text || '');
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function resolveOptions(value, arg) {
  if (typeof value === 'function') {
    try {
      return value(arg) || {};
    } catch (error) {
      return {};
    }
  }
  return value && typeof value === 'object' ? value : {};
}

function collectScreenConfigs(children) {
  var out = [];
  React.Children.forEach(children, function (child) {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment || child.type === Protected) {
      out = out.concat(collectScreenConfigs(child.props.children));
      return;
    }
    if (child.props && typeof child.props.name === 'string') {
      out.push({ name: child.props.name, options: child.props.options });
    }
  });
  return out;
}

function tabItems(dir, configs) {
  var items = [];
  var seen = {};
  function add(route, name, options) {
    if (!route || seen[route.key]) return;
    seen[route.key] = true;
    items.push({
      route: route,
      name: name,
      options: resolveOptions(options, { route: { name: name }, navigation: {} }),
    });
  }
  var prefix = dir ? dir + '/' : '';
  configs.forEach(function (config) {
    var target =
      table.routes.find(function (route) {
        return route.dir === dir && route.base === config.name;
      }) ||
      table.routes.find(function (route) {
        return route.dir === prefix + config.name && route.base === 'index';
      });
    add(target, config.name, config.options);
  });
  table.routes.forEach(function (route) {
    if (route.dir === dir) add(route, route.base, undefined);
  });
  return items;
}

function headerTitle(options, name) {
  return typeof options.title === 'string' ? options.title : capitalize(name);
}

function tabLabel(options, name) {
  if (typeof options.tabBarLabel === 'string') return options.tabBarLabel;
  return headerTitle(options, name);
}

function renderIcon(options, focused, color) {
  if (typeof options.tabBarIcon !== 'function') return null;
  try {
    return options.tabBarIcon({ focused: focused, color: color, size: 24 }) || null;
  } catch (error) {
    return null;
  }
}

function Header(props) {
  return React.createElement(
    'div',
    { style: { background: HEADER_STYLE.background, flexShrink: 0 } },
    React.createElement(EdgeSpacer, { edge: 'top' }),
    React.createElement(HeaderBar, props),
  );
}

function HeaderBar(props) {
  var canBack = router.canGoBack();
  return React.createElement(
    'div',
    { style: HEADER_STYLE },
    React.createElement(
      'button',
      {
        type: 'button',
        onClick: goBack,
        disabled: !canBack,
        'aria-label': 'Retour',
        style: {
          background: 'none',
          border: 'none',
          color: '#007aff',
          fontSize: 17,
          padding: 0,
          minWidth: 64,
          textAlign: 'left',
          cursor: canBack ? 'pointer' : 'default',
          opacity: canBack ? 1 : 0,
        },
      },
      '‹ Retour',
    ),
    React.createElement(
      'span',
      {
        style: {
          position: 'absolute',
          left: 64,
          right: 64,
          top: 0,
          bottom: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 17,
          fontWeight: 600,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        },
      },
      props.title,
    ),
  );
}

function FramedScreen(props) {
  if (!props.header) return React.createElement(React.Fragment, null, props.children);
  return React.createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    React.createElement(Header, { title: props.header }),
    React.createElement(
      'div',
      { style: { position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' } },
      React.createElement(BelowHeader, null, props.children),
    ),
  );
}

function routeTitle(route, params) {
  var segment = lastSegment(route);
  if (!(segment.charAt(0) === '[' && segment.charAt(segment.length - 1) === ']')) return segment;
  var name = segment.slice(1, -1).replace('...', '');
  if (params && params[name] !== undefined) return String(params[name]);
  var parts = route.key.split('/');
  return parts.length > 1 ? parts[parts.length - 2] : '';
}

function StackScreen(props) {
  var loc = useLocation();
  var options = screenConfigFor(props.config, props.route, props.dir);
  var configured = props.config && props.config.headerShown !== undefined ? props.config.headerShown : true;
  var shown = options.headerShown !== undefined ? options.headerShown : configured;
  var title = typeof options.title === 'string' ? options.title : routeTitle(props.route, loc.params);
  return React.createElement(FramedScreen, { header: shown && props.route ? title : null }, props.children);
}

/* Signale que le layout racine a affiché son navigateur (Stack, Tabs ou Slot). */
var rootMounted = false;
function useRootMounted(layout) {
  var isRoot = Boolean(layout && layout.isRoot);
  React.useEffect(function () {
    if (isRoot) rootMounted = true;
  }, [isRoot]);
}

/* Stack.Protected / Tabs.Protected : noms d'écrans autorisés et bloqués selon guard. */
function collectGuards(children, open, out) {
  React.Children.forEach(children, function (child) {
    if (!React.isValidElement(child)) return;
    if (child.type === Protected) collectGuards(child.props.children, open && Boolean(child.props.guard), out);
    else if (child.type === React.Fragment) collectGuards(child.props.children, open, out);
    else if (child.props && typeof child.props.name === 'string') (open ? out.allowed : out.blocked).push(child.props.name);
  });
  return out;
}

function Protected() {
  return null;
}

/* Écran courant bloqué par un guard : renvoie l'adresse du premier écran autorisé. */
function guardRedirect(children, dir, route) {
  if (!route) return null;
  var guards = collectGuards(children, true, { allowed: [], blocked: [] });
  if (guards.blocked.length === 0) return null;
  var prefix = dir ? dir + '/' : '';
  function matches(name, key) {
    return key === prefix + name || key.indexOf(prefix + name + '/') === 0;
  }
  var isBlocked = guards.blocked.some(function (name) { return matches(name, route.key); });
  if (!isBlocked) return null;
  for (var i = 0; i < guards.allowed.length; i++) {
    var candidates = table.routes.filter(function (item) { return matches(guards.allowed[i], item.key) && item.href.indexOf('[') < 0; });
    var target = candidates.find(function (item) { return item.base === 'index'; }) || candidates[0];
    if (target) return target.href;
  }
  return null;
}

function useGuards(children, dir, route) {
  var target = guardRedirect(children, dir, route);
  React.useEffect(function () {
    if (target) navigate(target, 'replace');
  }, [target]);
  return Boolean(target);
}

function StackRoot(props) {
  var outlet = React.useContext(OutletContext);
  var layout = React.useContext(LayoutContext);
  var loc = useLocation();
  useRootMounted(layout);
  if (useGuards(props.children, layout.dir, loc.route)) return null;
  return React.createElement(StackScreen, { config: layout.stack, dir: layout.dir, route: loc.route }, outlet);
}

function TabsRoot(props) {
  var outlet = React.useContext(OutletContext);
  var layout = React.useContext(LayoutContext);
  var loc = useLocation();
  useRootMounted(layout);
  var redirecting = useGuards(props.children, layout.dir, loc.route);
  var screenOptions = resolveOptions(props.screenOptions, {});
  var items = tabItems(layout.dir, collectScreenConfigs(props.children));
  var blocked = collectGuards(props.children, true, { allowed: [], blocked: [] }).blocked;
  if (redirecting) outlet = null;
  var activeItem = null;
  items.forEach(function (item) {
    if (loc.route && item.route.key === loc.route.key) activeItem = item;
  });
  var activeOptions = activeItem ? activeItem.options : {};
  var headerShown =
    activeOptions.headerShown !== undefined
      ? activeOptions.headerShown
      : screenOptions.headerShown !== undefined
        ? screenOptions.headerShown
        : true;
  var active = screenOptions.tabBarActiveTintColor || '#007aff';
  var inactive = screenOptions.tabBarInactiveTintColor || '#8e8e93';
  var barStyle = screenOptions.tabBarStyle && typeof screenOptions.tabBarStyle === 'object' ? screenOptions.tabBarStyle : {};
  var visible = items.filter(function (item) {
    return item.options.href !== null && blocked.indexOf(item.name) < 0;
  });
  var showBar = barStyle.display !== 'none' && visible.length > 0;

  return React.createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    React.createElement(
      'div',
      { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' } },
      headerShown && activeItem ? React.createElement(Header, { title: headerTitle(activeOptions, activeItem.name) }) : null,
      React.createElement('div', { style: { position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' } }, outlet),
    ),
    showBar
      ? React.createElement(
          'div',
          { style: { flexShrink: 0, backgroundColor: barStyle.backgroundColor || '#ffffff', borderTop: '1px solid ' + (barStyle.borderTopColor || 'rgba(0,0,0,0.12)') } },
          React.createElement('nav',
          {
            role: 'tablist',
            style: {
              display: 'flex',
              boxSizing: 'border-box',
              alignItems: 'stretch',
              paddingBottom: typeof barStyle.paddingBottom === 'number' ? barStyle.paddingBottom : 0,
              height: typeof barStyle.height === 'number' ? barStyle.height : 56,
            },
          },
          visible.map(function (item) {
            var focused = Boolean(loc.route) && item.route.key === loc.route.key;
            var color = focused ? active : inactive;
            var label = tabLabel(item.options, item.name);
            return React.createElement(
              'button',
              {
                key: item.route.key,
                type: 'button',
                role: 'tab',
                'aria-selected': focused,
                'aria-label': label,
                onClick: function () {
                  navigate(item.route.href, 'replace');
                },
                style: {
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  padding: '6px 2px',
                  background: 'none',
                  border: 'none',
                  color: color,
                  cursor: 'pointer',
                },
              },
              renderIcon(item.options, focused, color),
              screenOptions.tabBarShowLabel === false
                ? null
                : React.createElement(
                    'span',
                    {
                      style: {
                        maxWidth: '100%',
                        fontSize: 10,
                        lineHeight: '12px',
                        fontWeight: 500,
                        color: color,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      },
                    },
                    label,
                  ),
            );
          }),
          ),
          typeof barStyle.height === 'number' || typeof barStyle.paddingBottom === 'number' ? null : React.createElement(EdgeSpacer, { edge: 'bottom' }),
        )
      : null,
  );
}

function ScreenConfig() {
  return null;
}

StackRoot.Screen = ScreenConfig;
TabsRoot.Screen = ScreenConfig;
StackRoot.Protected = Protected;
TabsRoot.Protected = Protected;

export const Stack = StackRoot;
export const Tabs = TabsRoot;

export function Slot() {
  var outlet = React.useContext(OutletContext);
  useRootMounted(React.useContext(LayoutContext));
  return outlet || null;
}

function NotFoundView(path, initial) {
  return React.createElement(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        height: '100%',
        padding: 24,
        color: '#000000',
        fontFamily: 'system-ui, sans-serif',
        textAlign: 'center',
      },
    },
    React.createElement('p', { style: { margin: 0, fontSize: 15 } }, 'Écran introuvable : ' + path),
    React.createElement(
      'button',
      {
        type: 'button',
        onClick: function () {
          navigate(initial, 'replace');
        },
        style: {
          padding: '8px 14px',
          borderRadius: 8,
          border: '1px solid rgba(0,0,0,0.15)',
          background: '#ffffff',
          color: '#007aff',
          fontSize: 14,
          cursor: 'pointer',
        },
      },
      "Revenir à l'écran de départ",
    ),
  );
}

function LoadingView() {
  return React.createElement(
    'div',
    { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: 24, color: '#8e8e93', fontFamily: 'system-ui, sans-serif', fontSize: 14 } },
    'Chargement…',
  );
}

function suspended(node) {
  return React.createElement(React.Suspense, { fallback: React.createElement(LoadingView, null) }, node);
}

/*
 * Chaque écran est chargé à la demande : une erreur à l'initialisation du module
 * reste cantonnée à cet écran au lieu d'empêcher tout l'aperçu de démarrer.
 */
function lazyModule(load, name) {
  return React.lazy(function () {
    return load().then(function (mod) {
      var component = mod && (mod.default || (typeof mod === 'function' ? mod : null));
      if (typeof component !== 'function' && (typeof component !== 'object' || component === null)) {
        return {
          default: function () {
            return React.createElement('div', { style: { padding: 16, color: '#000000' } }, 'Aucun export par défaut : ' + name);
          },
        };
      }
      return { default: component };
    });
  });
}

class RouteErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.retry = this.retry.bind(this);
  }
  static getDerivedStateFromError(error) {
    return { error: error };
  }
  componentDidCatch(error) {
    if (typeof console !== 'undefined') console.error('[expo-router] écran ' + this.props.name + ' : ' + (error && error.message ? error.message : error));
  }
  retry() {
    this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    var message = this.state.error && this.state.error.message ? this.state.error.message : String(this.state.error);
    return React.createElement(
      'div',
      { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, height: '100%', padding: 24, color: '#000000', fontFamily: 'system-ui, sans-serif', textAlign: 'center' } },
      React.createElement('p', { style: { margin: 0, fontWeight: 600, fontSize: 15 } }, "Erreur dans l'écran " + this.props.name),
      React.createElement('p', { style: { margin: 0, fontSize: 13, color: '#8e8e93', wordBreak: 'break-word' } }, message),
      React.createElement('button', { type: 'button', onClick: this.retry, style: { padding: '8px 14px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.15)', background: '#ffffff', color: '#007aff', fontSize: 14, cursor: 'pointer' } }, 'Réessayer'),
    );
  }
}

function renderRoute(route) {
  var screen = route.component
    ? suspended(React.createElement(route.component))
    : React.createElement('div', { style: { padding: 16, color: '#000000' } }, 'Aucun export par défaut : ' + route.key);
  var outlet = React.createElement(RouteErrorBoundary, { name: route.key, key: route.key }, screen);
  for (var i = route.layoutDirs.length - 1; i >= 0; i--) {
    var dir = route.layoutDirs[i];
    var layout = table.layouts[dir];
    if (!layout || !layout.component) continue;
    outlet = React.createElement(
      OutletContext.Provider,
      { value: outlet },
      React.createElement(
        LayoutContext.Provider,
        { value: { dir: dir, stack: layout.stack } },
        React.createElement(
          RouteErrorBoundary,
          { name: dir + '/_layout' },
          suspended(React.createElement(layout.component)),
        ),
      ),
    );
  }
  return outlet;
}

/* Une intro vidéo peut durer avant que le navigateur ne s affiche. */
var ROOT_LAYOUT_TIMEOUT_MS = 40000;

class RootLayoutBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    this.props.onFail('erreur : ' + (error && error.message ? error.message : error));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/*
 * Démarrage réel : le _layout racine du projet est exécuté (providers, intro, redirections).
 * S'il échoue ou n'affiche aucun navigateur, l'aperçu direct des écrans prend le relais.
 */
export function PreviewRootShell(props) {
  var loc = useLocation();
  var failed = React.useState(false);
  var setFailed = failed[1];
  var fail = React.useCallback(function (reason) {
    console.warn('[expo-router] app/_layout non exécuté (' + reason + '). Affichage direct des écrans.');
    setFailed(true);
  }, [setFailed]);
  React.useEffect(function () {
    var timer = setTimeout(function () {
      if (!rootMounted) fail('aucun Stack, Tabs ou Slot affiché après ' + ROOT_LAYOUT_TIMEOUT_MS / 1000 + ' s');
    }, ROOT_LAYOUT_TIMEOUT_MS);
    return function () { clearTimeout(timer); };
  }, [fail]);
  if (failed[0] || !table.rootLayout) return props.fallback;
  return React.createElement(
    ScreenContext.Provider,
    { value: loc },
    React.createElement(
      OutletContext.Provider,
      { value: loc.route ? renderRoute(loc.route) : NotFoundView(loc.path, table.initial) },
      React.createElement(
        LayoutContext.Provider,
        { value: { dir: '', stack: table.rootStack, isRoot: true } },
        React.createElement(RootLayoutBoundary, { onFail: fail }, suspended(React.createElement(table.rootLayout))),
      ),
    ),
  );
}

export function PreviewRouterShell() {
  var loc = useLocation();
  var content = null;
  if (table && loc.route) {
    content = React.createElement(StackScreen, { config: table.rootStack, dir: '', route: loc.route }, renderRoute(loc.route));
  } else if (table) {
    content = NotFoundView(loc.path, table.initial);
  }
  return React.createElement(ScreenContext.Provider, { value: loc }, content);
}

export default router;
`;

const ICON_MODULE_HEADER = `import React from 'react';

function makeIcon(name) {
  return function Icon(props) {
    const size = props && props.size ? props.size : 16;
    const color = props && props.color ? props.color : 'currentColor';
    return React.createElement(
      'span',
      {
        'aria-label': name,
        style: {
          display: 'inline-block',
          width: size,
          height: size,
          lineHeight: size + 'px',
          fontSize: Math.round(size * 0.7),
          color: color,
          textAlign: 'center',
        },
      },
      name.charAt(0),
    );
  };
}
`;

const VIRTUAL_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Filet de sécurité : tout nom importé depuis un mock et absent de celui-ci reçoit un export tolérant.
 * Sans lui, l'import échoue à la compilation (« No matching export ») ou renvoie undefined à l'exécution.
 */
function withMissingExports(code, names) {
  const declared = new Set();
  for (const match of code.matchAll(/export\s+(?:const|let|var|function\*?|class|async\s+function)\s+([A-Za-z_$][\w$]*)/g)) {
    declared.add(match[1]);
  }
  for (const match of code.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) declared.add(name);
    }
  }
  const missing = names.filter((name) => name !== 'default' && !declared.has(name) && VIRTUAL_IDENTIFIER.test(name));
  if (missing.length === 0) return code;
  return `${code}\n${missing.map((name) => `export const ${name} = globalThis.__previewContextDefault();`).join('\n')}\n`;
}

/** Génère un module d'icônes avec un export nommé par icône réellement importée. */
function buildIconModule(names) {
  const exportLines = names
    .filter((name) => VIRTUAL_IDENTIFIER.test(name))
    .map((name) => `export const ${name} = makeIcon('${name}');`)
    .join('\n');
  return `${ICON_MODULE_HEADER}\n${exportLines}\nexport default makeIcon('Icon');\n`;
}

// @expo/vector-icons : familles courantes rendues en SVG via lucide-react (mapping de noms + fallback sûr).
const VECTOR_ICONS_MODULE = `import React from 'react';
import * as Lucide from 'lucide-react';

const ICON_ALIASES = {
  'add': 'Plus', 'add-circle': 'PlusCircle', 'arrow-back': 'ArrowLeft', 'arrow-forward': 'ArrowRight',
  'arrow-up': 'ArrowUp', 'arrow-down': 'ArrowDown', 'calendar': 'Calendar', 'camera': 'Camera',
  'checkmark': 'Check', 'checkmark-circle': 'CheckCircle', 'chevron-forward': 'ChevronRight',
  'chevron-back': 'ChevronLeft', 'close': 'X', 'close-circle': 'XCircle', 'cart': 'ShoppingCart',
  'create': 'Pencil', 'edit': 'Pencil', 'eye': 'Eye', 'eye-off': 'EyeOff', 'heart': 'Heart',
  'help-circle': 'HelpCircle', 'home': 'Home', 'information-circle': 'Info', 'lock-closed': 'Lock',
  'log-out': 'LogOut', 'mail': 'Mail', 'menu': 'Menu', 'more-horiz': 'MoreHorizontal',
  'more-vert': 'MoreVertical', 'notifications': 'Bell', 'person': 'User', 'play': 'Play',
  'pause': 'Pause', 'refresh': 'RefreshCw', 'remove': 'Minus', 'search': 'Search', 'settings': 'Settings',
  'share': 'Share2', 'star': 'Star', 'time': 'Clock', 'trash': 'Trash2', 'delete': 'Trash2',
  'warning': 'AlertTriangle', 'location': 'MapPin', 'send': 'Send', 'image': 'Image', 'videocam': 'Video',
  'call': 'Phone', 'chatbubble': 'MessageCircle', 'download': 'Download', 'filter': 'Filter',
  'flame': 'Flame', 'barbell': 'Dumbbell', 'fitness': 'Dumbbell', 'body': 'PersonStanding',
  'water': 'Droplet', 'moon': 'Moon', 'sunny': 'Sun', 'stats-chart': 'BarChart2', 'trophy': 'Trophy',
  'book': 'Book', 'list': 'List', 'grid': 'LayoutGrid'
};

function toPascal(name) {
  return String(name || '').split(/[- _]+/).filter(Boolean).map(function (part) {
    return part.charAt(0).toUpperCase() + part.slice(1);
  }).join('');
}

function resolveIcon(name) {
  const raw = String(name || '');
  const stripped = raw.replace(/-(outline|sharp|filled|round|two-tone|circle-outline)$/, '');
  const candidates = [ICON_ALIASES[raw], ICON_ALIASES[stripped], toPascal(raw), toPascal(stripped)];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (candidate && Lucide[candidate]) return Lucide[candidate];
  }
  return null;
}

function flatStyle(style) {
  if (!style) return undefined;
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle));
  return style;
}

function makeFamily(family) {
  function VectorIcon(props) {
    const size = props.size || 24;
    const color = props.color || 'currentColor';
    const Resolved = resolveIcon(props.name);
    if (Resolved) {
      return React.createElement(Resolved, { size: size, color: color, strokeWidth: 2, style: flatStyle(props.style) });
    }
    const letter = String(props.name || '?').charAt(0).toUpperCase();
    return React.createElement('span', {
      title: family + ': ' + props.name,
      style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: size, height: size, boxSizing: 'border-box', color: color, border: '1px dashed currentColor', borderRadius: 4, fontSize: Math.round(size * 0.55), fontWeight: 700, lineHeight: 1 },
    }, letter);
  }
  VectorIcon.displayName = family;
  return VectorIcon;
}

export const Ionicons = makeFamily('Ionicons');
export const Feather = makeFamily('Feather');
export const MaterialCommunityIcons = makeFamily('MaterialCommunityIcons');
export const MaterialIcons = makeFamily('MaterialIcons');
export const FontAwesome = makeFamily('FontAwesome');
export const FontAwesome5 = makeFamily('FontAwesome5');
export const FontAwesome6 = makeFamily('FontAwesome6');
export const AntDesign = makeFamily('AntDesign');
export const Entypo = makeFamily('Entypo');
export const EvilIcons = makeFamily('EvilIcons');
export const Fontisto = makeFamily('Fontisto');
export const Foundation = makeFamily('Foundation');
export const Octicons = makeFamily('Octicons');
export const SimpleLineIcons = makeFamily('SimpleLineIcons');
export const Zocial = makeFamily('Zocial');

export default {
  Ionicons: Ionicons, Feather: Feather, MaterialCommunityIcons: MaterialCommunityIcons,
  MaterialIcons: MaterialIcons, FontAwesome: FontAwesome, FontAwesome5: FontAwesome5, FontAwesome6: FontAwesome6,
  AntDesign: AntDesign, Entypo: Entypo, EvilIcons: EvilIcons, Fontisto: Fontisto, Foundation: Foundation,
  Octicons: Octicons, SimpleLineIcons: SimpleLineIcons, Zocial: Zocial,
};
`;

/** lucide-react-native est servi par lucide-react (vraies icônes SVG). Une icône absente retombe sur une lettre. */
function buildLucideModule(names) {
  const exportLines = names
    .filter((name) => VIRTUAL_IDENTIFIER.test(name))
    .map((name) => `export const ${name} = Lucide.${name} ?? makeIcon('${name}');`)
    .join('\n');
  return `${ICON_MODULE_HEADER}import * as Lucide from 'lucide-react';\n${exportLines}\nexport default Lucide;\n`;
}

const SAFE_AREA_MOCK = `import React from 'react';
import { View } from 'react-native-web';

/* L'app occupe tout l'écran du téléphone ou de la tablette : l'encoche et la barre d'accueil la recouvrent. */
function deviceInsets() {
  var width = window.innerWidth;
  var height = window.innerHeight;
  if (width === 390 && height === 844) return { top: 47, bottom: 34, left: 0, right: 0 };
  if (width === 820 && height === 1180) return { top: 24, bottom: 20, left: 0, right: 0 };
  return { top: 0, bottom: 0, left: 0, right: 0 };
}

function deviceFrame() {
  return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
}

export const SafeAreaInsetsContext = React.createContext(null);
export const SafeAreaFrameContext = React.createContext(null);
export const initialWindowMetrics = { insets: deviceInsets(), frame: deviceFrame() };

function useWindowSize() {
  var update = React.useReducer(function (n) { return n + 1; }, 0)[1];
  React.useEffect(function () {
    window.addEventListener('resize', update);
    return function () { window.removeEventListener('resize', update); };
  }, []);
}

/* Part de chaque marge réellement recouverte par le système, selon la position de l'élément. */
function useMeasuredInsets() {
  useWindowSize();
  var ref = React.useRef(null);
  var state = React.useState({ top: 0, bottom: 0 });
  var value = state[0];
  var setValue = state[1];
  React.useLayoutEffect(function () {
    var node = ref.current;
    if (!node || !node.getBoundingClientRect) return undefined;
    function measure() {
      var rect = node.getBoundingClientRect();
      if (rect.width === 0) return;
      var insets = deviceInsets();
      var top = Math.min(insets.top, Math.max(0, Math.round(insets.top - rect.top)));
      var bottom = Math.min(insets.bottom, Math.max(0, Math.round(insets.bottom - (window.innerHeight - rect.bottom))));
      setValue(function (old) { return old.top === top && old.bottom === bottom ? old : { top: top, bottom: bottom }; });
    }
    measure();
    var observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener('resize', measure);
    return function () {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return [ref, value];
}

export function SafeAreaProvider(props) {
  return React.createElement(React.Fragment, null, props.children);
}

export function SafeAreaView(props) {
  var measured = useMeasuredInsets();
  var edges = props.edges;
  function has(edge) {
    if (!edges) return true;
    return Array.isArray(edges) ? edges.indexOf(edge) >= 0 : Boolean(edges[edge]) && edges[edge] !== 'off';
  }
  var rest = Object.assign({}, props);
  delete rest.edges;
  delete rest.mode;
  var inner = { };
  if (has('top') && measured[1].top) inner.borderTopWidth = measured[1].top;
  if (has('bottom') && measured[1].bottom) inner.borderBottomWidth = measured[1].bottom;
  inner.borderTopColor = 'transparent';
  inner.borderBottomColor = 'transparent';
  return React.createElement(View, Object.assign({}, rest, { ref: measured[0], style: [props.style, inner] }), props.children);
}

/* Espace réservé à l'encoche (edge top) ou à la barre d'accueil (edge bottom), nul si l'élément n'y touche pas. */
export function EdgeSpacer(props) {
  var measured = useMeasuredInsets();
  return React.createElement('div', { ref: measured[0], 'aria-hidden': true, style: { height: measured[1][props.edge], flexShrink: 0 } });
}

export function useSafeAreaInsets() {
  useWindowSize();
  return React.useContext(SafeAreaInsetsContext) || deviceInsets();
}

/* Sous un en-tête, la marge haute est déjà prise en compte par celui-ci. */
export function BelowHeader(props) {
  var insets = useSafeAreaInsets();
  return React.createElement(SafeAreaInsetsContext.Provider, { value: Object.assign({}, insets, { top: 0 }) }, props.children);
}

export function useSafeAreaFrame() {
  useWindowSize();
  return deviceFrame();
}

export default SafeAreaProvider;
`;

const LINEAR_GRADIENT_MOCK = `import React from 'react';

function flatten(style) {
  return [].concat(style || []).reduce(function (acc, item) {
    return Object.assign(acc, item || {});
  }, {});
}

export function LinearGradient(props) {
  const colors = props.colors || [];
  const background = colors.length ? 'linear-gradient(to bottom, ' + colors.join(', ') + ')' : 'transparent';
  const style = Object.assign({ background: background }, flatten(props.style));
  return React.createElement('div', { style: style }, props.children);
}

export default LinearGradient;
`;

const STATUS_BAR_MOCK = `import React from 'react';

/* Comme sur un téléphone, la dernière barre d'état montée décide de la couleur affichée. */
var stack = [];
var forced = null;

function publish() {
  var style = forced || (stack.length ? stack[stack.length - 1].style : 'auto');
  if (window.parent !== window) window.parent.postMessage({ type: 'preview-studio:status-bar', style: String(style || 'auto') }, '*');
}

export function StatusBar(props) {
  React.useEffect(function () {
    var entry = { style: props.style };
    stack.push(entry);
    publish();
    return function () {
      stack = stack.filter(function (item) { return item !== entry; });
      publish();
    };
  }, [props.style]);
  return null;
}

export function setStatusBarStyle(style) {
  forced = style;
  publish();
}
export function setStatusBarHidden() {}
export function setStatusBarBackgroundColor() {}
export function setStatusBarTranslucent() {}
export function setStatusBarNetworkActivityIndicatorVisible() {}

export default StatusBar;
`;

const HAPTICS_MOCK = `export const ImpactFeedbackStyle = { Light: 'light', Medium: 'medium', Heavy: 'heavy', Rigid: 'rigid', Soft: 'soft' };
export const NotificationFeedbackType = { Success: 'success', Warning: 'warning', Error: 'error' };
export async function impactAsync() {}
export async function notificationAsync() {}
export async function selectionAsync() {}
`;

const MOCK_FLATTEN = `function flatten(style) {
  return [].concat(style || []).reduce(function (acc, item) {
    return Object.assign(acc, item || {});
  }, {});
}
`;

const REANIMATED_MOCK = `import React from 'react';

${MOCK_FLATTEN}
function makeAnimated(tag) {
  return function AnimatedComponent(props) {
    const rest = Object.assign({}, props, { style: flatten(props.style) });
    delete rest.entering;
    delete rest.exiting;
    delete rest.layout;
    return React.createElement(tag, rest, props.children);
  };
}

const AnimatedView = makeAnimated('div');
const AnimatedText = makeAnimated('span');
const AnimatedImage = makeAnimated('img');
const AnimatedScrollView = makeAnimated('div');

export const Animated = {
  View: AnimatedView,
  Text: AnimatedText,
  Image: AnimatedImage,
  ScrollView: AnimatedScrollView,
  createAnimatedComponent: function (component) {
    return component;
  },
};

export function useSharedValue(initialValue) {
  const ref = React.useRef(null);
  if (ref.current === null) ref.current = { value: initialValue };
  return ref.current;
}

export function useDerivedValue(compute) {
  return useSharedValue(compute());
}

export function useAnimatedStyle(updater) {
  try {
    return updater() || {};
  } catch (error) {
    return {};
  }
}

export function useAnimatedProps(updater) {
  try {
    return updater() || {};
  } catch (error) {
    return {};
  }
}

export function withTiming(toValue) {
  return toValue;
}

export function withSpring(toValue) {
  return toValue;
}

export function withDelay(delay, animation) {
  return animation;
}

export function withRepeat(animation) {
  return animation;
}

export function withSequence() {
  return arguments[arguments.length - 1];
}

export function runOnJS(fn) {
  return fn;
}

export function runOnUI(fn) {
  return fn;
}

export const Easing = {
  linear: function (t) {
    return t;
  },
  ease: function (t) {
    return t;
  },
};

// Animations d'entrée / sortie : API chaînable (FadeIn.duration(300).delay(100)) sans effet visuel.
function chainable() {
  const api = {};
  ['duration', 'delay', 'springify', 'damping', 'stiffness', 'withInitialValues', 'easing', 'build', 'getDuration'].forEach(
    function (name) {
      api[name] = function () {
        return api;
      };
    },
  );
  return api;
}

export const FadeIn = chainable();
export const FadeOut = chainable();
export const FadeInDown = chainable();
export const FadeInUp = chainable();
export const FadeOutDown = chainable();
export const FadeOutUp = chainable();
export const SlideInRight = chainable();
export const SlideInLeft = chainable();

export default Animated;
`;

const SVG_MOCK = `import React from 'react';

${MOCK_FLATTEN}
function makeSvgElement(tag) {
  return function SvgElement(props) {
    return React.createElement(tag, Object.assign({}, props, { style: flatten(props.style) }), props.children);
  };
}

export const Svg = makeSvgElement('svg');
export const Path = makeSvgElement('path');
export const Circle = makeSvgElement('circle');
export const Rect = makeSvgElement('rect');
export const G = makeSvgElement('g');
export const Defs = makeSvgElement('defs');
export const LinearGradient = makeSvgElement('linearGradient');
export const RadialGradient = makeSvgElement('radialGradient');
export const Stop = makeSvgElement('stop');
export const Line = makeSvgElement('line');
export const Polygon = makeSvgElement('polygon');
export const Polyline = makeSvgElement('polyline');
export const Ellipse = makeSvgElement('ellipse');
export const Text = makeSvgElement('text');
export const Use = makeSvgElement('use');
export const ClipPath = makeSvgElement('clipPath');

export default Svg;
`;

const BLUR_MOCK = `import React from 'react';

${MOCK_FLATTEN}
export function BlurView(props) {
  const style = Object.assign({ backgroundColor: 'rgba(0, 0, 0, 0.3)' }, flatten(props.style));
  return React.createElement('div', { style: style }, props.children);
}

export default BlurView;
`;

const CONSTANTS_MOCK = `const expoConfig = { name: 'App', slug: 'app', version: '1.0.0', orientation: 'portrait', extra: {} };

const Constants = {
  expoConfig: expoConfig,
  manifest: expoConfig,
  manifest2: null,
  executionEnvironment: 'storeClient',
  appOwnership: null,
  platform: { web: {} },
  deviceName: 'Web',
  isDevice: false,
  sessionId: '',
  statusBarHeight: 0,
  systemFonts: [],
  nativeAppVersion: '1.0.0',
  nativeBuildVersion: '1',
};

export { expoConfig };
export default Constants;
`;

const ASYNC_STORAGE_MOCK = `const PREFIX = 'rnas:';
const memory = {};

function getStore() {
  try {
    return window.localStorage;
  } catch (error) {
    return null;
  }
}

function rawGet(key) {
  const store = getStore();
  try {
    if (store) return store.getItem(PREFIX + key);
  } catch (error) {}
  return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
}

function rawSet(key, value) {
  const store = getStore();
  try {
    if (store) {
      store.setItem(PREFIX + key, value);
      return;
    }
  } catch (error) {}
  memory[key] = value;
}

function rawRemove(key) {
  const store = getStore();
  try {
    if (store) store.removeItem(PREFIX + key);
  } catch (error) {}
  delete memory[key];
}

function rawKeys() {
  const store = getStore();
  try {
    if (store) {
      const keys = [];
      for (let i = 0; i < store.length; i += 1) {
        const name = store.key(i);
        if (name && name.indexOf(PREFIX) === 0) keys.push(name.slice(PREFIX.length));
      }
      return keys;
    }
  } catch (error) {}
  return Object.keys(memory);
}

function rawClear() {
  rawKeys().forEach((key) => rawRemove(key));
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

export const AsyncStorage = {
  getItem: function (key) {
    return Promise.resolve(rawGet(String(key)));
  },
  setItem: function (key, value) {
    rawSet(String(key), String(value));
    return Promise.resolve(null);
  },
  removeItem: function (key) {
    rawRemove(String(key));
    return Promise.resolve(null);
  },
  clear: function () {
    rawClear();
    return Promise.resolve(null);
  },
  getAllKeys: function () {
    return Promise.resolve(rawKeys());
  },
  multiGet: function (keys) {
    return Promise.resolve(keys.map(function (key) {
      return [key, rawGet(String(key))];
    }));
  },
  multiSet: function (pairs) {
    pairs.forEach(function (pair) {
      rawSet(String(pair[0]), String(pair[1]));
    });
    return Promise.resolve(null);
  },
  multiRemove: function (keys) {
    keys.forEach(function (key) {
      rawRemove(String(key));
    });
    return Promise.resolve(null);
  },
  mergeItem: function (key, value) {
    const current = parseJson(rawGet(String(key))) || {};
    const next = Object.assign({}, current, parseJson(String(value)) || {});
    rawSet(String(key), JSON.stringify(next));
    return Promise.resolve(null);
  },
};

export const getItem = AsyncStorage.getItem;
export const setItem = AsyncStorage.setItem;
export const removeItem = AsyncStorage.removeItem;
export const clear = AsyncStorage.clear;
export const getAllKeys = AsyncStorage.getAllKeys;
export const multiGet = AsyncStorage.multiGet;
export const multiSet = AsyncStorage.multiSet;
export const multiRemove = AsyncStorage.multiRemove;
export const mergeItem = AsyncStorage.mergeItem;

export default AsyncStorage;
`;

const EXPO_SECURE_STORE_MOCK = `const PREFIX = 'expo-secure:';
const memory = {};

function getStore() {
  try {
    return window.localStorage;
  } catch (error) {
    return null;
  }
}

function storeGet(key) {
  const store = getStore();
  try {
    if (store) return store.getItem(PREFIX + key);
  } catch (error) {}
  return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
}

function storeSet(key, value) {
  const store = getStore();
  try {
    if (store) {
      store.setItem(PREFIX + key, value);
      return;
    }
  } catch (error) {}
  memory[key] = value;
}

function storeDelete(key) {
  const store = getStore();
  try {
    if (store) store.removeItem(PREFIX + key);
  } catch (error) {}
  delete memory[key];
}

export const AFTER_FIRST_UNLOCK = 'AFTER_FIRST_UNLOCK';
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY';
export const ALWAYS = 'ALWAYS';
export const ALWAYS_THIS_DEVICE_ONLY = 'ALWAYS_THIS_DEVICE_ONLY';
export const WHEN_PASSCODE_SET_THIS_DEVICE_ONLY = 'WHEN_PASSCODE_SET_THIS_DEVICE_ONLY';
export const WHEN_UNLOCKED = 'WHEN_UNLOCKED';
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 'WHEN_UNLOCKED_THIS_DEVICE_ONLY';

export function isAvailableAsync() {
  return Promise.resolve(true);
}

export function getItemAsync(key) {
  return Promise.resolve(storeGet(String(key)));
}

export function setItemAsync(key, value) {
  storeSet(String(key), String(value));
  return Promise.resolve();
}

export function deleteItemAsync(key) {
  storeDelete(String(key));
  return Promise.resolve();
}

export default { isAvailableAsync, getItemAsync, setItemAsync, deleteItemAsync };
`;

const EXPO_IMAGE_MOCK = `import React from 'react';
import { Image as RNWImage } from 'react-native-web';

const RESIZE_MODES = { cover: 'cover', contain: 'contain', fill: 'stretch', none: 'center', 'scale-down': 'contain' };

function resolveSource(source) {
  if (typeof source === 'string') return { uri: source };
  if (source && typeof source === 'object' && 'uri' in source) return source;
  return { uri: '' };
}

export function Image(props) {
  return React.createElement(RNWImage, {
    source: resolveSource(props.source),
    style: props.style,
    resizeMode: RESIZE_MODES[props.contentFit] || 'cover',
    onLoad: props.onLoad,
    onError: props.onError,
    accessibilityLabel: props.accessibilityLabel,
    testID: props.testID,
  });
}

export default Image;
`;

const EXPO_FONT_MOCK = `import React from 'react';

/*
 * expo-font : chargement réel des polices du projet (Data URL) via l'API FontFace.
 * Jamais bloquant : en cas d'échec ou de délai dépassé, l'écran s'affiche avec la police de secours.
 */
var FONT_TIMEOUT_MS = 4000;
var fonts = {};

// Une source de police est une Data URL, un blob ou une URL. Un simple nom de famille n'est pas à charger.
function isFontSource(text) {
  return text.indexOf('data:') === 0 || text.indexOf('blob:') === 0 || text.indexOf('http') === 0 || text.charAt(0) === '/';
}

function sourceOf(value) {
  var candidate = null;
  if (typeof value === 'string') candidate = value;
  else if (value && typeof value === 'object' && typeof value.uri === 'string') candidate = value.uri;
  else if (value && typeof value === 'object' && typeof value.default === 'string') candidate = value.default;
  return candidate && isFontSource(candidate) ? candidate : null;
}

function normalizeMap(nameOrMap, source) {
  if (typeof nameOrMap === 'string') {
    var single = {};
    single[nameOrMap] = source;
    return single;
  }
  return nameOrMap || {};
}

function loadOne(family, value) {
  var existing = fonts[family];
  if (existing) return existing.promise;
  var src = sourceOf(value);
  if (!src || typeof FontFace === 'undefined' || typeof document === 'undefined') {
    // Police déjà disponible côté navigateur (nom seul) : rien à charger.
    fonts[family] = { status: 'loaded', promise: Promise.resolve() };
    return fonts[family].promise;
  }
  var entry = { status: 'loading', promise: null };
  fonts[family] = entry;
  var attempt = new Promise(function (resolve, reject) {
    var face = new FontFace(family, 'url("' + src + '")');
    face.load().then(function (loaded) {
      document.fonts.add(loaded);
      resolve();
    }, reject);
  });
  entry.promise = attempt.then(
    function () {
      entry.status = 'loaded';
    },
    function (error) {
      entry.status = 'error';
      console.warn('[preview] police non chargée : ' + family, error);
    },
  );
  return entry.promise;
}

export function loadAsync(nameOrMap, source) {
  var map = normalizeMap(nameOrMap, source);
  return Promise.all(
    Object.keys(map).map(function (name) {
      return loadOne(name, map[name]);
    }),
  ).then(function () {
    return undefined;
  });
}

function allLoaded(map) {
  return Object.keys(map).every(function (name) {
    return fonts[name] !== undefined && fonts[name].status === 'loaded';
  });
}

export function useFonts(nameOrMap, source) {
  var map = normalizeMap(nameOrMap, source);
  var key = Object.keys(map)
    .sort()
    .map(function (name) {
      return name + '=' + (sourceOf(map[name]) ? 'src' : 'name');
    })
    .join('|');
  var state = React.useState(function () {
    return allLoaded(map);
  });
  var loaded = state[0];
  var setLoaded = state[1];
  React.useEffect(
    function () {
      var cancelled = false;
      var timer = setTimeout(function () {
        if (!cancelled) setLoaded(true);
      }, FONT_TIMEOUT_MS);
      loadAsync(map).then(function () {
        if (cancelled) return;
        clearTimeout(timer);
        setLoaded(true);
      });
      return function () {
        cancelled = true;
        clearTimeout(timer);
      };
    },
    [key],
  );
  return [loaded, null];
}

export function isLoaded(name) {
  return Boolean(fonts[name] && fonts[name].status === 'loaded');
}

export function isLoading(name) {
  return Boolean(fonts[name] && fonts[name].status === 'loading');
}

export function unloadAsync(names) {
  var list = typeof names === 'string' ? [names] : names || [];
  list.forEach(function (name) {
    delete fonts[name];
  });
  return Promise.resolve();
}

export function processFontFamily(name) {
  return name;
}

export const FontDisplay = { AUTO: 'auto', BLOCK: 'block', SWAP: 'swap', FALLBACK: 'fallback', OPTIONAL: 'optional' };

export default { useFonts, loadAsync, isLoaded, isLoading, unloadAsync, processFontFamily, FontDisplay };
`;

const EXPO_SPLASH_SCREEN_MOCK = `export function preventAutoHideAsync() {
  return Promise.resolve(true);
}

export function hideAsync() {
  return Promise.resolve(true);
}

export function setOptions() {}

export default { preventAutoHideAsync, hideAsync, setOptions };
`;

const EXPO_LINKING_MOCK = `export function openURL(url) {
  try {
    window.open(String(url), '_blank', 'noopener');
  } catch (error) {}
  return Promise.resolve(true);
}

export function canOpenURL() {
  return Promise.resolve(true);
}

export function openSettings() {
  return Promise.resolve();
}

export function createURL(path) {
  return window.location.origin + '/' + String(path || '').replace(/^[/]+/, '');
}

export function useURL() {
  return null;
}

export function useLinkingURL() {
  return null;
}

export function getInitialURL() {
  return Promise.resolve(null);
}

export function getLinkingURL() {
  return null;
}

export function addEventListener() {
  return { remove: function () {} };
}

export function parse(url) {
  try {
    var parsed = new URL(String(url));
    var query = {};
    parsed.searchParams.forEach(function (value, key) { query[key] = value; });
    return { scheme: parsed.protocol.replace(':', ''), hostname: parsed.hostname, path: parsed.pathname.replace(/^[/]+/, '') || null, queryParams: query };
  } catch (error) {
    return { scheme: null, hostname: null, path: String(url), queryParams: {} };
  }
}

export default { openURL, canOpenURL, openSettings, createURL, useURL, useLinkingURL, getInitialURL, getLinkingURL, addEventListener, parse };
`;

const EXPO_CLIPBOARD_MOCK = `export function setStringAsync(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(String(text)).then(function () {
        return true;
      }, function () {
        return false;
      });
    }
  } catch (error) {}
  return Promise.resolve(false);
}

export function getStringAsync() {
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      return navigator.clipboard.readText().then(function (text) {
        return text;
      }, function () {
        return '';
      });
    }
  } catch (error) {}
  return Promise.resolve('');
}

export default { setStringAsync, getStringAsync };
`;

const EXPO_WEB_BROWSER_MOCK = `export const WebBrowserResultType = { CANCEL: 'cancel', DISMISS: 'dismiss', OPENED: 'opened', LOCKED: 'locked' };

export function openBrowserAsync(url) {
  try {
    window.open(String(url), '_blank', 'noopener');
  } catch (error) {}
  return Promise.resolve({ type: WebBrowserResultType.OPENED });
}

export function openAuthSessionAsync(url, redirectUrl) {
  if (!globalThis.__previewIsAuthorize(url)) return Promise.resolve({ type: WebBrowserResultType.CANCEL });
  return globalThis.__previewOAuth(url).then(function (result) {
    if (!result) return { type: WebBrowserResultType.CANCEL };
    return { type: 'success', url: String(redirectUrl || '') + result.search + result.hash };
  });
}

export function maybeCompleteAuthSession() {
  return { type: 'failed', message: 'preview' };
}

export function warmUpAsync() { return Promise.resolve({}); }
export function coolDownAsync() { return Promise.resolve({}); }

export function dismissBrowser() {
  return Promise.resolve({ type: WebBrowserResultType.DISMISS });
}

export default { WebBrowserResultType, openBrowserAsync, openAuthSessionAsync, dismissBrowser };
`;

// Mock générique : utilisé pour tout paquet Expo / React Native exclu sans mock dédié.
// Les composants (majuscule) deviennent des conteneurs transparents, les hooks renvoient [true, null],
// les fonctions renvoient undefined (ou une Promise pour les *Async), et le default est un proxy tolérant.
const GENERIC_MOCK_HEADER = `import React from 'react';

function __passthrough(props) {
  return React.createElement('div', { style: { display: 'contents' } }, props && props.children);
}

function __noop() {
  return undefined;
}

function __asyncNoop() {
  return Promise.resolve(undefined);
}

function __hookNoop() {
  return [true, null];
}

const __generic = new Proxy(__passthrough, {
  get: function (target, key) {
    if (key in target) return target[key];
    if (typeof key === 'symbol') return undefined;
    return __noop;
  },
});
`;

function buildGenericModule(names) {
  const lines = names
    .filter((name) => VIRTUAL_IDENTIFIER.test(name) && name !== 'default')
    .map((name) => {
      if (/^use[A-Z]/.test(name)) return `export function ${name}() { return __hookNoop(); }`;
      if (/^[A-Z]/.test(name)) return `export const ${name} = __passthrough;`;
      if (/Async$/.test(name)) return `export const ${name} = __asyncNoop;`;
      return `export const ${name} = __noop;`;
    });
  return `${GENERIC_MOCK_HEADER}\n${lines.join('\n')}\nexport default __generic;\n`;
}

/** Modules natifs remplacés par des mocks web. Chaque import est réécrit vers le fichier mock. */
// Graphiques (react-native-chart-kit) : rendus par un cadre visible, car le moteur SVG natif n'existe pas sur le web.
const CHART_KIT_MOCK = `import React from 'react';
function ChartPlaceholder(props) {
  return React.createElement('div', {
    role: 'img',
    'aria-label': 'Graphique (aperçu)',
    style: {
      width: props.width || '100%',
      height: props.height || 220,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 12,
      background: 'rgba(148, 163, 184, 0.12)',
      color: '#94a3b8',
      fontSize: 13,
    },
  }, 'Graphique indisponible en aperçu');
}
export const LineChart = ChartPlaceholder;
export const BarChart = ChartPlaceholder;
export const PieChart = ChartPlaceholder;
export const ProgressChart = ChartPlaceholder;
export const ContributionGraph = ChartPlaceholder;
export const StackedBarChart = ChartPlaceholder;
export const AbstractChart = ChartPlaceholder;
export default ChartPlaceholder;
`;

/** Mock React Navigation (@react-navigation/*) : navigateurs Stack, Tabs et Drawer simplifiés, sans expo-router. */
const REACT_NAVIGATION_MOCK = `import React from 'react';
import { EdgeSpacer } from './__safe_area.js';

var NavContext = React.createContext(null);
var RouteContext = React.createContext(null);
var FocusContext = React.createContext(true);
var ContainerRefContext = React.createContext(null);
var keyCounter = 0;

var DefaultTheme = {
  dark: false,
  colors: { primary: '#007aff', background: '#ffffff', card: '#ffffff', text: '#000000', border: '#c6c6c8', notification: '#ff3b30' },
  fonts: {},
};
var DarkTheme = {
  dark: true,
  colors: { primary: '#0a84ff', background: '#000000', card: '#1c1c1e', text: '#ffffff', border: '#38383a', notification: '#ff453a' },
  fonts: {},
};

function warnNav(message) {
  if (typeof console !== 'undefined') console.warn('[react-navigation] ' + message);
}

function makeRoute(name, params) {
  keyCounter += 1;
  return { key: name + '-' + keyCounter, name: name, params: params };
}

function readOptions(value, route, navigation) {
  if (typeof value === 'function') {
    try {
      return value({ route: route, navigation: navigation, theme: DefaultTheme }) || {};
    } catch (error) {
      warnNav('options invalides pour ' + (route ? route.name : '?') + ' : ' + (error && error.message ? error.message : error));
      return {};
    }
  }
  return value || {};
}

function collectScreens(children, out) {
  React.Children.forEach(children, function (child) {
    if (!child || typeof child !== 'object' || !child.props) return;
    if (child.type === React.Fragment || (child.type && child.type.__rnGroup)) {
      collectScreens(child.props.children, out);
      return;
    }
    if (child.props.name === undefined) return;
    out.push({
      name: child.props.name,
      component: child.props.component || child.props.getComponent ? (child.props.component || child.props.getComponent()) : null,
      render: typeof child.props.children === 'function' ? child.props.children : null,
      options: child.props.options,
      initialParams: child.props.initialParams,
    });
  });
  return out;
}

function NavigationContainer(props, ref) {
  return React.createElement(ContainerRefContext.Provider, { value: ref || null }, props.children);
}
var NavigationContainerForward = React.forwardRef(NavigationContainer);
NavigationContainerForward.displayName = 'NavigationContainer';

export { NavigationContainerForward as NavigationContainer };

export function createNavigationContainerRef() {
  return {
    current: null,
    isReady: function () { return Boolean(this.current); },
    navigate: function () { if (this.current) this.current.navigate.apply(null, arguments); },
    goBack: function () { if (this.current) this.current.goBack(); },
    getRootState: function () { return this.current ? this.current.getState() : undefined; },
    addListener: function () { return function () {}; },
    removeListener: function () {},
  };
}

/* Écran chargé à la demande : son module n'est évalué qu'au premier affichage. */
export function __previewLazyScreen(load, name) {
  return React.lazy(function () {
    return load().then(function (mod) {
      var component = mod && mod[name];
      if (!component) throw new Error('export introuvable : ' + name);
      return { default: component };
    });
  });
}

class PaneErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.retry = this.retry.bind(this);
  }
  static getDerivedStateFromError(error) {
    return { error: error };
  }
  componentDidCatch(error) {
    warnNav('erreur de rendu dans ' + this.props.name + ' : ' + (error && error.message ? error.message : error));
  }
  retry() {
    this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    var message = this.state.error && this.state.error.message ? this.state.error.message : String(this.state.error);
    return React.createElement(
      'div',
      { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, height: '100%', padding: 24, color: DefaultTheme.colors.text, fontFamily: 'system-ui, sans-serif', textAlign: 'center' } },
      React.createElement('p', { style: { margin: 0, fontWeight: 600, fontSize: 15 } }, "Erreur dans l'écran " + this.props.name),
      React.createElement('p', { style: { margin: 0, fontSize: 13, color: '#8e8e93', wordBreak: 'break-word' } }, message),
      React.createElement('button', { type: 'button', onClick: this.retry, style: { padding: '8px 14px', borderRadius: 8, border: '1px solid ' + DefaultTheme.colors.border, background: DefaultTheme.colors.card, color: DefaultTheme.colors.primary, fontSize: 14, cursor: 'pointer' } }, 'Réessayer'),
    );
  }
}

function createNavigatorKind(kind) {
  function Screen() { return null; }
  function Group() { return null; }
  Group.__rnGroup = true;

  function Navigator(props) {
    var parent = React.useContext(NavContext);
    var containerRef = React.useContext(ContainerRefContext);
    var forceUpdate = React.useReducer(function (n) { return n + 1; }, 0)[1];

    var screens = collectScreens(props.children, []);
    var byName = {};
    screens.forEach(function (screen) { byName[screen.name] = screen; });

    var store = React.useRef(null);
    if (store.current === null) {
      var first = props.initialRouteName && byName[props.initialRouteName] ? props.initialRouteName : (screens[0] ? screens[0].name : null);
      var routes = [];
      if (first !== null) {
        if (kind === 'stack') {
          routes = [makeRoute(first, byName[first].initialParams)];
        } else {
          routes = screens.map(function (screen) { return makeRoute(screen.name, screen.initialParams); });
        }
      }
      var startIndex = 0;
      for (var r = 0; r < routes.length; r += 1) if (routes[r].name === first) startIndex = r;
      store.current = { state: { index: startIndex, routes: routes }, options: {}, byName: byName, parent: parent, screenOptions: props.screenOptions };
    }
    var s = store.current;
    s.byName = byName;
    s.parent = parent;
    s.screenOptions = props.screenOptions;

    function commit(next) {
      s.state = next;
      forceUpdate();
    }

    function openScreen(name, params, mode) {
      var target = s.byName[name];
      if (!target) {
        if (s.parent) return s.parent.navigate(name, params);
        warnNav('écran inconnu : ' + name);
        return undefined;
      }
      var current = s.state;
      if (kind === 'stack') {
        var list = current.routes.slice();
        if (mode === 'replace') {
          list[list.length - 1] = makeRoute(name, params !== undefined ? params : target.initialParams);
        } else if (mode === 'push') {
          list.push(makeRoute(name, params !== undefined ? params : target.initialParams));
        } else {
          var found = -1;
          for (var i = list.length - 1; i >= 0; i -= 1) {
            if (list[i].name === name) { found = i; break; }
          }
          if (found >= 0) {
            var merged = params !== undefined ? Object.assign({}, list[found].params, params) : list[found].params;
            list = list.slice(0, found + 1);
            list[found] = Object.assign({}, list[found], { params: merged });
          } else {
            list.push(makeRoute(name, params !== undefined ? params : target.initialParams));
          }
        }
        commit({ index: list.length - 1, routes: list });
        return undefined;
      }
      var tabIndex = -1;
      for (var t = 0; t < current.routes.length; t += 1) {
        if (current.routes[t].name === name) { tabIndex = t; break; }
      }
      var tabRoutes = current.routes.slice();
      if (tabIndex < 0) {
        tabRoutes.push(makeRoute(name, params !== undefined ? params : target.initialParams));
        tabIndex = tabRoutes.length - 1;
      } else if (params !== undefined) {
        tabRoutes[tabIndex] = Object.assign({}, tabRoutes[tabIndex], { params: Object.assign({}, tabRoutes[tabIndex].params, params) });
      }
      commit({ index: tabIndex, routes: tabRoutes });
      return undefined;
    }

    function goBack() {
      var current = s.state;
      if (kind === 'stack' && current.routes.length > 1) {
        var list = current.routes.slice(0, -1);
        commit({ index: list.length - 1, routes: list });
        return true;
      }
      if (kind !== 'stack' && current.index !== 0) {
        commit({ index: 0, routes: current.routes });
        return true;
      }
      if (s.parent) return s.parent.goBack();
      return false;
    }

    function canGoBack() {
      var current = s.state;
      if (kind === 'stack' && current.routes.length > 1) return true;
      if (kind !== 'stack' && current.index !== 0) return true;
      return Boolean(s.parent && s.parent.canGoBack());
    }

    function setRouteParams(params) {
      var current = s.state;
      var list = current.routes.slice();
      var at = current.index;
      list[at] = Object.assign({}, list[at], { params: Object.assign({}, list[at].params, params || {}) });
      commit({ index: current.index, routes: list });
    }

    function dispatch(action) {
      var type = action && action.type;
      var payload = (action && action.payload) || {};
      if (type === 'NAVIGATE' || type === 'JUMP_TO') return openScreen(payload.name, payload.params, 'navigate');
      if (type === 'PUSH') return openScreen(payload.name, payload.params, 'push');
      if (type === 'REPLACE') return openScreen(payload.name, payload.params, 'replace');
      if (type === 'GO_BACK') return goBack();
      if (type === 'POP') {
        for (var n = 0; n < (payload.count || 1); n += 1) goBack();
        return undefined;
      }
      if (type === 'POP_TO_TOP' && kind === 'stack') {
        var base = s.state.routes[0];
        commit({ index: 0, routes: [base] });
        return undefined;
      }
      if (type === 'SET_PARAMS') return setRouteParams(payload.params);
      if (type === 'RESET' && payload.routes) {
        var reset = payload.routes.map(function (route) { return makeRoute(route.name, route.params); });
        commit({ index: reset.length - 1, routes: reset });
        return undefined;
      }
      warnNav('action non prise en charge : ' + type);
      return undefined;
    }

    var navigation = {
      navigate: function (name, params) {
        if (name && typeof name === 'object') return openScreen(name.name, name.params, 'navigate');
        return openScreen(name, params, 'navigate');
      },
      push: function (name, params) { return openScreen(name, params, 'push'); },
      replace: function (name, params) { return openScreen(name, params, 'replace'); },
      jumpTo: function (name, params) { return openScreen(name, params, 'navigate'); },
      goBack: goBack,
      pop: function (count) { return dispatch({ type: 'POP', payload: { count: count || 1 } }); },
      popToTop: function () { return dispatch({ type: 'POP_TO_TOP' }); },
      canGoBack: canGoBack,
      setParams: setRouteParams,
      setOptions: function (options) {
        var current = s.state.routes[s.state.index];
        s.options[current.key] = Object.assign({}, s.options[current.key] || {}, options || {});
        forceUpdate();
      },
      dispatch: dispatch,
      getState: function () { return s.state; },
      getParent: function () { return s.parent; },
      isFocused: function () { return true; },
      addListener: function () { return function () {}; },
      removeListener: function () {},
      openDrawer: function () {},
      closeDrawer: function () {},
      toggleDrawer: function () {},
    };

    if (!parent && containerRef) containerRef.current = navigation;

    var current = s.state;
    if (current.routes.length === 0) return null;
    var route = current.routes[current.index];
    var screen = s.byName[route.name];
    var defaults = readOptions(s.screenOptions, route, navigation);
    var own = readOptions(screen ? screen.options : null, route, navigation);
    var options = Object.assign({}, defaults, own, s.options[route.key] || {});


    var headerShown = options.headerShown !== false;
    var title = typeof options.title === 'string' ? options.title : route.name;
    var headerNodes = [];
    if (headerShown) {
      var backButton = kind === 'stack' && canGoBack()
        ? React.createElement('button', {
            key: 'back',
            type: 'button',
            'aria-label': 'Retour',
            onClick: function () { goBack(); },
            style: { border: 0, background: 'transparent', color: DefaultTheme.colors.primary, fontSize: 17, cursor: 'pointer', padding: '0 8px 0 0' },
          }, '‹ Retour')
        : null;
      headerNodes.push(React.createElement('div', {
        key: 'header',
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 44, padding: '0 12px', borderBottom: '1px solid ' + DefaultTheme.colors.border, background: DefaultTheme.colors.card, color: DefaultTheme.colors.text, fontWeight: 600, fontSize: 17, flexShrink: 0 },
      }, [
        React.createElement('div', { key: 'left', style: { minWidth: 72, textAlign: 'left' } }, backButton),
        React.createElement('div', { key: 'title', style: { flex: 1, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title),
        React.createElement('div', { key: 'right', style: { minWidth: 72 } }),
      ]));
    }

    if (kind !== 'stack') {
      if (!s.visited) s.visited = {};
      s.visited[route.key] = true;
    }
    var panes = current.routes
      .filter(function (r) { return kind === 'stack' ? r.key === route.key : Boolean(s.visited[r.key]); })
      .map(function (r) {
        var active = r.key === route.key;
        var rScreen = s.byName[r.name];
        var pane = null;
        if (!rScreen) pane = React.createElement('div', { style: { padding: 16 } }, 'Écran introuvable : ' + r.name);
        else if (rScreen.component) pane = React.createElement(rScreen.component, { navigation: navigation, route: r });
        else if (rScreen.render) pane = rScreen.render({ navigation: navigation, route: r });
        return React.createElement(RouteContext.Provider, { key: r.key, value: r },
          React.createElement(NavContext.Provider, { value: navigation },
            React.createElement(FocusContext.Provider, { value: active },
              React.createElement('div', { style: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, display: active ? 'flex' : 'none', flexDirection: 'column', overflow: 'hidden' } },
                React.createElement(PaneErrorBoundary, { name: r.name },
                  React.createElement(React.Suspense, { fallback: null }, pane))))));
      });

    var children = [];
    if (headerShown) children.push(React.createElement('div', { key: 'top', style: { background: DefaultTheme.colors.card, flexShrink: 0 } }, React.createElement(EdgeSpacer, { edge: 'top' })));
    children.push(headerNodes[0] || null);
    children.push(React.createElement('div', { key: 'content', style: { position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' } }, panes));

    if (kind !== 'stack') {
      var tint = (s.screenOptions && s.screenOptions.tabBarActiveTintColor) || DefaultTheme.colors.primary;
      var inactive = (s.screenOptions && s.screenOptions.tabBarInactiveTintColor) || '#8e8e93';
      var items = current.routes.map(function (tabRoute, index) {
        var tabScreen = s.byName[tabRoute.name];
        var tabOptions = Object.assign({}, readOptions(s.screenOptions, tabRoute, navigation), readOptions(tabScreen ? tabScreen.options : null, tabRoute, navigation), s.options[tabRoute.key] || {});
        var focused = index === current.index;
        var color = focused ? tint : inactive;
        var label = typeof tabOptions.tabBarLabel === 'string' ? tabOptions.tabBarLabel : (typeof tabOptions.title === 'string' ? tabOptions.title : tabRoute.name);
        var icon = typeof tabOptions.tabBarIcon === 'function' ? tabOptions.tabBarIcon({ focused: focused, color: color, size: 24 }) : null;
        return React.createElement('button', {
          key: tabRoute.key,
          type: 'button',
          role: 'tab',
          'aria-selected': focused ? 'true' : 'false',
          onClick: function () { openScreen(tabRoute.name, undefined, 'navigate'); },
          style: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, border: 0, background: 'transparent', color: color, fontSize: 11, padding: '6px 0', cursor: 'pointer' },
        }, [icon ? React.createElement('span', { key: 'i' }, icon) : null, React.createElement('span', { key: 'l' }, label)]);
      });
      children.push(React.createElement('nav', {
        key: 'tabbar',
        role: 'tablist',
        style: { display: 'flex', flexShrink: 0, borderTop: '1px solid ' + DefaultTheme.colors.border, background: DefaultTheme.colors.card },
      }, items));
      children.push(React.createElement('div', { key: 'bottom', style: { background: DefaultTheme.colors.card, flexShrink: 0 } }, React.createElement(EdgeSpacer, { edge: 'bottom' })));
    }

    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } }, children.filter(Boolean));
  }
  Navigator.displayName = kind + 'Navigator';
  return { Navigator: Navigator, Screen: Screen, Group: Group };
}

export function createNativeStackNavigator() { return createNavigatorKind('stack'); }
export function createStackNavigator() { return createNavigatorKind('stack'); }
export function createBottomTabNavigator() { return createNavigatorKind('tabs'); }
export function createMaterialTopTabNavigator() { return createNavigatorKind('tabs'); }
export function createDrawerNavigator() { return createNavigatorKind('tabs'); }

var NOOP_NAVIGATION = {
  navigate: function () {}, push: function () {}, replace: function () {}, goBack: function () {},
  canGoBack: function () { return false; }, setParams: function () {}, setOptions: function () {},
  dispatch: function () {}, getState: function () { return { index: 0, routes: [] }; }, getParent: function () { return undefined; },
  isFocused: function () { return true; }, addListener: function () { return function () {}; }, removeListener: function () {},
};

export function useNavigation() {
  var navigation = React.useContext(NavContext);
  if (!navigation) {
    warnNav('useNavigation doit être appelé dans un écran.');
    return NOOP_NAVIGATION;
  }
  return navigation;
}

export function useRoute() {
  var route = React.useContext(RouteContext);
  return route || { key: '', name: '', params: {} };
}

export function useIsFocused() {
  return React.useContext(FocusContext);
}

export function useFocusEffect(effect) {
  var focused = React.useContext(FocusContext);
  var latest = React.useRef(effect);
  latest.current = effect;
  React.useEffect(function () {
    if (!focused) return undefined;
    var cleanup = latest.current();
    return typeof cleanup === 'function' ? cleanup : undefined;
  }, [focused]);
}

export function useNavigationState(selector) {
  var navigation = useNavigation();
  return selector(navigation.getState());
}

export function useTheme() {
  return DefaultTheme;
}

export function useLinkTo() {
  return function () { warnNav("useLinkTo n'est pas simulé dans l'aperçu."); };
}

export function ThemeProvider(props) {
  return props.children;
}

export function getFocusedRouteNameFromRoute(route) {
  return route && route.state && route.state.routes ? route.state.routes[route.state.index].name : undefined;
}

export var CommonActions = {
  navigate: function (name, params) { return { type: 'NAVIGATE', payload: { name: name, params: params } }; },
  goBack: function () { return { type: 'GO_BACK' }; },
  reset: function (state) { return { type: 'RESET', payload: state }; },
  setParams: function (params) { return { type: 'SET_PARAMS', payload: { params: params } }; },
};

export var StackActions = {
  push: function (name, params) { return { type: 'PUSH', payload: { name: name, params: params } }; },
  replace: function (name, params) { return { type: 'REPLACE', payload: { name: name, params: params } }; },
  pop: function (count) { return { type: 'POP', payload: { count: count || 1 } }; },
  popToTop: function () { return { type: 'POP_TO_TOP' }; },
};

export { DefaultTheme, DarkTheme };
export default {};
`;

/** Mock expo-video : lecteur réel pour une URL, fin simulée pour une vidéo locale absente. */
const EXPO_VIDEO_MOCK = `import React from 'react';

function sourceUri(source) {
  if (typeof source === 'string') return source;
  if (source && typeof source === 'object') return source.uri || (typeof source.default === 'string' ? source.default : '');
  return '';
}

function isPlayable(uri) {
  return /^(https?:|blob:|data:video)/.test(uri);
}

/*
 * Lecteur vidéo de l'aperçu. Une URL lisible passe par un élément video réel.
 * Une vidéo locale, absente de l'aperçu, est simulée : prête puis terminée au bout d'une seconde,
 * pour que les écrans qui attendent la fin d'une intro continuent leur parcours.
 */
var played = new Set();

class PreviewVideoPlayer {
  constructor(source) {
    this.listeners = {};
    this.timers = [];
    this.element = null;
    this.playing = false;
    this.loop = false;
    this.muted = false;
    this.volume = 1;
    this.playbackRate = 1;
    this.currentTime = 0;
    this.duration = 0;
    this.status = 'idle';
    this.source = source;
  }
  addListener(name, callback) {
    var self = this;
    var list = this.listeners[name] || (this.listeners[name] = []);
    list.push(callback);
    return {
      remove: function () {
        self.listeners[name] = (self.listeners[name] || []).filter(function (item) { return item !== callback; });
      },
    };
  }
  removeListener(name, callback) {
    this.listeners[name] = (this.listeners[name] || []).filter(function (item) { return item !== callback; });
  }
  removeAllListeners() { this.listeners = {}; }
  emit(name, payload) {
    (this.listeners[name] || []).slice().forEach(function (callback) { callback(payload); });
  }
  setStatus(status, error) {
    var old = this.status;
    this.status = status;
    this.emit('statusChange', { status: status, oldStatus: old, error: error });
  }
  setPlaying(value) {
    if (this.playing === value) return;
    this.playing = value;
    this.emit('playingChange', { isPlaying: value, oldIsPlaying: !value });
  }
  clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }
  simulate() {
    var self = this;
    this.clearTimers();
    this.timers.push(setTimeout(function () {
      self.duration = 1;
      self.setStatus('readyToPlay');
      self.emit('timeUpdate', { currentTime: 0.1, bufferedPosition: 1 });
    }, 200));
    this.timers.push(setTimeout(function () {
      self.currentTime = self.duration;
      if (self.loop) return;
      self.setPlaying(false);
      self.emit('playToEnd');
    }, 1200));
  }
  attach(element) {
    this.element = element;
    if (!element) return;
    element.loop = this.loop;
    element.muted = this.muted;
    element.volume = this.volume;
    if (this.playing) this.startElement();
  }
  startElement() {
    var self = this;
    var element = this.element;
    var result = element.play();
    if (result && result.catch) {
      result.catch(function () {
        if (self.element !== element || !self.playing) return;
        /* Lecture sonore bloquée par le navigateur : muette d'abord, le son revient au premier toucher. */
        element.muted = true;
        window.addEventListener('pointerdown', function () {
          if (self.element === element && !self.muted) element.muted = false;
        }, { once: true, capture: true });
        var retry = element.play();
        if (retry && retry.catch) retry.catch(function () {});
      });
    }
  }
  play() {
    this.setPlaying(true);
    var uri = sourceUri(this.source);
    if (!isPlayable(uri) || (played.has(uri) && !this.element)) this.simulate();
    else if (this.element) this.startElement();
  }
  pause() {
    this.clearTimers();
    this.setPlaying(false);
    if (this.element) this.element.pause();
  }
  replace(source) {
    this.source = source;
    this.emit('sourceChange', { source: source });
    if (this.playing && !isPlayable(sourceUri(source))) this.simulate();
  }
  replaceAsync(source) {
    this.replace(source);
    return Promise.resolve();
  }
  replay() {
    this.currentTime = 0;
    if (this.element) this.element.currentTime = 0;
    this.play();
  }
  seekBy(seconds) {
    this.currentTime += seconds;
    if (this.element) this.element.currentTime += seconds;
  }
  generateThumbnailsAsync() { return Promise.resolve([]); }
  release() {
    this.clearTimers();
    this.listeners = {};
  }
}

export function createVideoPlayer(source) {
  return new PreviewVideoPlayer(source);
}

export function useVideoPlayer(source, setup) {
  var state = React.useState(function () {
    var player = new PreviewVideoPlayer(source);
    if (typeof setup === 'function') setup(player);
    return player;
  });
  return state[0];
}

function flatten(style) {
  if (Array.isArray(style)) return Object.assign.apply(null, [{}].concat(style.map(flatten)));
  return style && typeof style === 'object' ? style : {};
}

export const VideoView = React.forwardRef(function VideoView(props, ref) {
  var player = props.player;
  var uri = sourceUri(player && player.source);
  var elementRef = React.useRef(null);
  React.useImperativeHandle(ref, function () {
    return {
      enterFullscreen: function () { return Promise.resolve(); },
      exitFullscreen: function () { return Promise.resolve(); },
      startPictureInPicture: function () { return Promise.resolve(); },
      stopPictureInPicture: function () { return Promise.resolve(); },
    };
  });
  React.useEffect(function () {
    if (!player || !player.attach || !elementRef.current) return undefined;
    player.attach(elementRef.current);
    return function () { player.attach(null); };
  }, [player, uri]);
  var style = Object.assign({ display: 'block', backgroundColor: '#000000' }, flatten(props.style));
  var seen = React.useState(function () { return uri.indexOf('data:') === 0 && played.has(uri); })[0];
  if (!isPlayable(uri) || seen) return React.createElement('div', { style: style, 'aria-label': 'Vidéo non disponible dans l aperçu' });
  return React.createElement('video', {
    ref: elementRef,
    src: uri,
    playsInline: true,
    controls: props.nativeControls !== false,
    style: Object.assign(style, { objectFit: props.contentFit || 'contain' }),
    onLoadedMetadata: function (event) {
      player.duration = event.currentTarget.duration || 0;
      player.setStatus('readyToPlay');
    },
    onLoadedData: function () { if (props.onFirstFrameRender) props.onFirstFrameRender(); },
    onTimeUpdate: function (event) {
      player.currentTime = event.currentTarget.currentTime;
      player.emit('timeUpdate', { currentTime: player.currentTime, bufferedPosition: player.duration });
    },
    onError: function () { played.add(uri); player.setStatus('error', { message: 'Vidéo illisible' }); },
    onEnded: function () {
      played.add(uri);
      player.setPlaying(false);
      player.emit('playToEnd');
    },
  });
});

export function isPictureInPictureSupported() { return false; }
export function clearVideoCacheAsync() { return Promise.resolve(); }
export function setVideoCacheSizeAsync() { return Promise.resolve(); }
export function getCurrentVideoCacheSize() { return 0; }

export default { VideoView: VideoView, useVideoPlayer: useVideoPlayer, createVideoPlayer: createVideoPlayer };
`;

/** Mock expo-audio : lecteurs et enregistreurs silencieux. */
const EXPO_AUDIO_MOCK = `import React from 'react';

var GRANTED = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };

function subscription() {
  return { remove: function () {} };
}

/* Audio silencieux : l'interface réagit (lecture, pause) sans produire de son. */
export function createAudioPlayer(source) {
  return {
    id: 'preview-audio', source: source, playing: false, paused: true, muted: false, loop: false, volume: 1,
    playbackRate: 1, currentTime: 0, duration: 0, isLoaded: true, isBuffering: false,
    play: function () { this.playing = true; this.paused = false; },
    pause: function () { this.playing = false; this.paused = true; },
    replace: function (next) { this.source = next; },
    seekTo: function (seconds) { this.currentTime = seconds; return Promise.resolve(); },
    setPlaybackRate: function (rate) { this.playbackRate = rate; },
    addListener: subscription,
    removeAllListeners: function () {},
    remove: function () {},
    release: function () {},
  };
}

export function useAudioPlayer(source) {
  return React.useState(function () { return createAudioPlayer(source); })[0];
}

export function useAudioPlayerStatus(player) {
  return {
    playing: Boolean(player && player.playing), currentTime: player ? player.currentTime : 0, duration: 0,
    isLoaded: true, isBuffering: false, didJustFinish: false, mute: false, loop: false, playbackRate: 1,
  };
}

export function useAudioRecorder() {
  return React.useState(function () {
    return {
      uri: null, isRecording: false, currentTime: 0,
      prepareToRecordAsync: function () { return Promise.resolve(); },
      record: function () { this.isRecording = true; },
      pause: function () { this.isRecording = false; },
      stop: function () { this.isRecording = false; return Promise.resolve(); },
      getStatus: function () { return { isRecording: this.isRecording, durationMillis: 0, canRecord: true }; },
      addListener: subscription,
    };
  })[0];
}

export function useAudioRecorderState(recorder) {
  return { isRecording: Boolean(recorder && recorder.isRecording), durationMillis: 0, canRecord: true, metering: -160 };
}

export function useAudioSampleListener() {}
export function setAudioModeAsync() { return Promise.resolve(); }
export function setIsAudioActiveAsync() { return Promise.resolve(); }
export function requestRecordingPermissionsAsync() { return Promise.resolve(GRANTED); }
export function getRecordingPermissionsAsync() { return Promise.resolve(GRANTED); }

export const RecordingPresets = { HIGH_QUALITY: {}, LOW_QUALITY: {} };
export const AudioQuality = { MIN: 0, LOW: 32, MEDIUM: 64, HIGH: 96, MAX: 127 };
export const AudioModule = {
  requestRecordingPermissionsAsync: requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync: getRecordingPermissionsAsync,
  setAudioModeAsync: setAudioModeAsync,
};

export default AudioModule;
`;

/** Mock react-native-gesture-handler : composants react-native-web et toucher simple. */
const GESTURE_HANDLER_MOCK = `import React from 'react';
import * as RNW from 'react-native-web';

export const ScrollView = RNW.ScrollView;
export const FlatList = RNW.FlatList;
export const Switch = RNW.Switch;
export const TextInput = RNW.TextInput;
export const RefreshControl = RNW.RefreshControl;
export const Pressable = RNW.Pressable;
export const TouchableOpacity = RNW.TouchableOpacity;
export const TouchableHighlight = RNW.TouchableHighlight;
export const TouchableWithoutFeedback = RNW.TouchableWithoutFeedback;
export const TouchableNativeFeedback = RNW.TouchableOpacity;
export const RectButton = RNW.Pressable;
export const BorderlessButton = RNW.Pressable;
export const BaseButton = RNW.Pressable;
export const PureNativeButton = RNW.Pressable;

/* Comme dans la bibliothèque : la racine occupe tout l'espace, sauf style contraire. */
export function GestureHandlerRootView(props) {
  return React.createElement(RNW.View, Object.assign({}, props, { style: [{ flex: 1 }, props.style] }));
}

export function gestureHandlerRootHOC(Component) {
  return function WithGestureRoot(props) {
    return React.createElement(GestureHandlerRootView, null, React.createElement(Component, props));
  };
}

function Passthrough(props) {
  return React.createElement(React.Fragment, null, props.children);
}

export const PanGestureHandler = Passthrough;
export const TapGestureHandler = Passthrough;
export const LongPressGestureHandler = Passthrough;
export const PinchGestureHandler = Passthrough;
export const RotationGestureHandler = Passthrough;
export const FlingGestureHandler = Passthrough;
export const NativeViewGestureHandler = Passthrough;

function makeGesture(kind) {
  var gesture = { kind: kind, handlers: {}, children: [] };
  var proxy = new Proxy(gesture, {
    get: function (target, key) {
      if (key in target || typeof key === 'symbol') return target[key];
      return function (value) {
        if (typeof value === 'function') target.handlers[key] = value;
        return proxy;
      };
    },
  });
  return proxy;
}

function compose(kind) {
  return function () {
    var gesture = makeGesture(kind);
    gesture.children = Array.prototype.slice.call(arguments);
    return gesture;
  };
}

export const Gesture = {
  Tap: function () { return makeGesture('tap'); },
  LongPress: function () { return makeGesture('longPress'); },
  Pan: function () { return makeGesture('pan'); },
  Pinch: function () { return makeGesture('pinch'); },
  Rotation: function () { return makeGesture('rotation'); },
  Fling: function () { return makeGesture('fling'); },
  Hover: function () { return makeGesture('hover'); },
  Native: function () { return makeGesture('native'); },
  Manual: function () { return makeGesture('manual'); },
  ForceTouch: function () { return makeGesture('forceTouch'); },
  Race: compose('race'),
  Simultaneous: compose('simultaneous'),
  Exclusive: compose('exclusive'),
};

function runTap(gesture, event) {
  if (!gesture) return;
  if (gesture.kind === 'tap') {
    ['onBegin', 'onStart', 'onEnd', 'onFinalize'].forEach(function (name) {
      if (gesture.handlers[name]) gesture.handlers[name](event, true);
    });
  }
  gesture.children.forEach(function (child) { runTap(child, event); });
}

/* Seul le toucher simple est simulé ; glisser et pincer restent sans effet dans l'aperçu. */
export function GestureDetector(props) {
  return React.createElement(
    'div',
    {
      style: { display: 'contents' },
      onClick: function (event) {
        runTap(props.gesture, { x: event.clientX, y: event.clientY, absoluteX: event.clientX, absoluteY: event.clientY, numberOfPointers: 1 });
      },
    },
    props.children,
  );
}

export const Swipeable = React.forwardRef(function Swipeable(props, ref) {
  React.useImperativeHandle(ref, function () {
    return { close: function () {}, openLeft: function () {}, openRight: function () {}, reset: function () {} };
  });
  return React.createElement(RNW.View, { style: props.containerStyle }, props.children);
});

export const DrawerLayout = Passthrough;
export const State = { UNDETERMINED: 0, FAILED: 1, BEGAN: 2, CANCELLED: 3, ACTIVE: 4, END: 5 };
export const Directions = { RIGHT: 1, LEFT: 2, UP: 4, DOWN: 8 };
export function enableLegacyWebImplementation() {}

export default Swipeable;
`;

/** Mock expo-network : état réseau réel du navigateur. Sans lui, les apps se croiraient hors ligne. */
const EXPO_NETWORK_MOCK = `import React from 'react';

export const NetworkStateType = { NONE: 'NONE', UNKNOWN: 'UNKNOWN', CELLULAR: 'CELLULAR', WIFI: 'WIFI', ETHERNET: 'ETHERNET', OTHER: 'OTHER' };

function current() {
  var online = navigator.onLine !== false;
  return { type: online ? NetworkStateType.WIFI : NetworkStateType.NONE, isConnected: online, isInternetReachable: online };
}

export function getNetworkStateAsync() { return Promise.resolve(current()); }
export function getIpAddressAsync() { return Promise.resolve('0.0.0.0'); }
export function isAirplaneModeEnabledAsync() { return Promise.resolve(false); }

export function addNetworkStateListener(listener) {
  function notify() { listener(current()); }
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return {
    remove: function () {
      window.removeEventListener('online', notify);
      window.removeEventListener('offline', notify);
    },
  };
}

export function useNetworkState() {
  var state = React.useState(current);
  React.useEffect(function () {
    var subscription = addNetworkStateListener(state[1]);
    return function () { subscription.remove(); };
  }, []);
  return state[0];
}

export default { NetworkStateType, getNetworkStateAsync, addNetworkStateListener, useNetworkState };
`;

/** Mock expo-crypto : s'appuie sur l'API Web Crypto du navigateur. */
const EXPO_CRYPTO_MOCK = `export const CryptoDigestAlgorithm = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA384: 'SHA-384', SHA512: 'SHA-512' };
export const CryptoEncoding = { HEX: 'hex', BASE64: 'base64' };

export function getRandomValues(array) { return window.crypto.getRandomValues(array); }
export function getRandomBytes(count) { return window.crypto.getRandomValues(new Uint8Array(count)); }
export function getRandomBytesAsync(count) { return Promise.resolve(getRandomBytes(count)); }
export function randomUUID() { return window.crypto.randomUUID(); }
export function digest(algorithm, data) { return window.crypto.subtle.digest(algorithm, data); }

export function digestStringAsync(algorithm, text, options) {
  return digest(algorithm, new TextEncoder().encode(text)).then(function (buffer) {
    var bytes = Array.from(new Uint8Array(buffer));
    if (options && options.encoding === 'base64') return btoa(String.fromCharCode.apply(null, bytes));
    return bytes.map(function (byte) { return ('0' + byte.toString(16)).slice(-2); }).join('');
  });
}

export default { CryptoDigestAlgorithm, CryptoEncoding, getRandomValues, getRandomBytes, getRandomBytesAsync, randomUUID, digest, digestStringAsync };
`;

/** Mock expo-sensors : capteurs absents, annoncés comme tels. */
const EXPO_SENSORS_MOCK = `function sensor() {
  return {
    isAvailableAsync: function () { return Promise.resolve(false); },
    getPermissionsAsync: function () { return Promise.resolve({ status: 'undetermined', granted: false, canAskAgain: false, expires: 'never' }); },
    requestPermissionsAsync: function () { return Promise.resolve({ status: 'denied', granted: false, canAskAgain: false, expires: 'never' }); },
    addListener: function () { return { remove: function () {} }; },
    removeAllListeners: function () {},
    setUpdateInterval: function () {},
    watchStepCount: function () { return { remove: function () {} }; },
    getStepCountAsync: function () { return Promise.resolve({ steps: 0 }); },
  };
}

export const Pedometer = sensor();
export const Accelerometer = sensor();
export const Gyroscope = sensor();
export const Magnetometer = sensor();
export const Barometer = sensor();
export const DeviceMotion = sensor();
export const LightSensor = sensor();

export default { Pedometer, Accelerometer, Gyroscope, Magnetometer, Barometer, DeviceMotion, LightSensor };
`;

/** Mock expo-image-picker : sélecteur de fichiers du navigateur. */
const EXPO_IMAGE_PICKER_MOCK = `var GRANTED = { status: 'granted', granted: true, canAskAgain: true, expires: 'never', accessPrivileges: 'all' };

export const MediaTypeOptions = { All: 'All', Images: 'Images', Videos: 'Videos' };
export const CameraType = { back: 'back', front: 'front' };
export const PermissionStatus = { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' };

export function requestCameraPermissionsAsync() { return Promise.resolve(GRANTED); }
export function getCameraPermissionsAsync() { return Promise.resolve(GRANTED); }
export function requestMediaLibraryPermissionsAsync() { return Promise.resolve(GRANTED); }
export function getMediaLibraryPermissionsAsync() { return Promise.resolve(GRANTED); }

export function launchImageLibraryAsync(options) {
  return new Promise(function (resolve) {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('cancel', function () { resolve({ canceled: true, assets: null }); });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) { resolve({ canceled: true, assets: null }); return; }
      var reader = new FileReader();
      reader.onerror = function () { resolve({ canceled: true, assets: null }); };
      reader.onload = function () {
        var uri = String(reader.result);
        var image = new Image();
        function finish() {
          resolve({
            canceled: false,
            assets: [{
              uri: uri, width: image.naturalWidth, height: image.naturalHeight, type: 'image', fileName: file.name, fileSize: file.size,
              mimeType: file.type, base64: options && options.base64 ? uri.slice(uri.indexOf(',') + 1) : undefined,
            }],
          });
        }
        image.onload = finish;
        image.onerror = finish;
        image.src = uri;
      };
      reader.readAsDataURL(file);
    });
    input.click();
  });
}

export function launchCameraAsync(options) { return launchImageLibraryAsync(options); }

export default { MediaTypeOptions, launchImageLibraryAsync, launchCameraAsync };
`;

/** Mock expo-asset : les fichiers embarqués sont des Data URL, lisibles directement. */
const EXPO_ASSET_MOCK = `export class Asset {
  constructor(source) {
    var uri = typeof source === 'string' ? source : (source && (source.uri || source.default)) || '';
    this.uri = uri;
    this.localUri = uri;
    this.name = 'asset';
    this.type = '';
    this.hash = null;
    this.width = null;
    this.height = null;
    this.downloaded = true;
  }
  static fromModule(source) { return new Asset(source); }
  static fromURI(uri) { return new Asset(uri); }
  static fromMetadata(meta) { return new Asset(meta && meta.uri); }
  static loadAsync(sources) {
    return Promise.resolve([].concat(sources).map(function (source) { return new Asset(source); }));
  }
  downloadAsync() { return Promise.resolve(this); }
}

var resolved = new Map();
export function useAssets(sources) {
  var list = [].concat(sources);
  var key = list.join('|');
  if (!resolved.has(key)) resolved.set(key, list.map(function (source) { return new Asset(source); }));
  return [resolved.get(key), undefined];
}

export default { Asset, useAssets };
`;

/** Mock expo-file-system : fichiers en mémoire et lecture des assets embarqués. */
const EXPO_FILE_SYSTEM_MOCK = `var files = new Map();

export const documentDirectory = 'preview:///documents/';
export const cacheDirectory = 'preview:///cache/';
export const bundleDirectory = 'preview:///bundle/';
export const EncodingType = { UTF8: 'utf8', Base64: 'base64' };

export function readAsStringAsync(uri, options) {
  if (files.has(uri)) return Promise.resolve(files.get(uri));
  return fetch(uri)
    .then(function (response) { return response.arrayBuffer(); })
    .then(function (buffer) {
      var bytes = new Uint8Array(buffer);
      if (!options || options.encoding !== 'base64') return new TextDecoder().decode(bytes);
      var binary = '';
      for (var i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
      return btoa(binary);
    });
}

export function writeAsStringAsync(uri, contents) {
  files.set(uri, String(contents));
  return Promise.resolve();
}

export function deleteAsync(uri) {
  files.delete(uri);
  return Promise.resolve();
}

export function getInfoAsync(uri) {
  var exists = files.has(uri) || uri.indexOf('data:') === 0;
  return Promise.resolve({ exists: exists, uri: uri, isDirectory: false, size: exists && files.has(uri) ? files.get(uri).length : 0 });
}

export function makeDirectoryAsync() { return Promise.resolve(); }
export function readDirectoryAsync() { return Promise.resolve([]); }
export function downloadAsync(url) { return Promise.resolve({ uri: url, status: 200, headers: {} }); }

export function copyAsync(options) {
  return readAsStringAsync(options.from).then(function (contents) { files.set(options.to, contents); });
}

export function moveAsync(options) {
  return copyAsync(options).then(function () { files.delete(options.from); });
}

export default { documentDirectory, cacheDirectory, EncodingType, readAsStringAsync, writeAsStringAsync, deleteAsync, getInfoAsync };
`;

/** Mock react-native-webview : iframe isolée, avec messages dans les deux sens pour les pages embarquées. */
const WEBVIEW_MOCK = `import React from 'react';
import { View } from 'react-native-web';

var nextId = 0;
var BRIDGE = '(function(){window.ReactNativeWebView={postMessage:function(d){parent.postMessage({__previewWebView:String(d)},"*")}};' +
  'addEventListener("message",function(e){if(e.source===parent&&e.data&&typeof e.data.__previewInject==="string"){(0,eval)(e.data.__previewInject)}});})();';

export const WebView = React.forwardRef(function WebView(props, ref) {
  var frame = React.useRef(null);
  var id = React.useState(function () { nextId += 1; return nextId; })[0];
  var latest = React.useRef(props);
  latest.current = props;
  function inject(code) {
    if (frame.current && frame.current.contentWindow) frame.current.contentWindow.postMessage({ __previewInject: String(code) }, '*');
  }
  React.useImperativeHandle(ref, function () {
    return {
      injectJavaScript: inject,
      postMessage: function (data) { if (frame.current) frame.current.contentWindow.postMessage(data, '*'); },
      reload: function () { if (frame.current) { var node = frame.current; node.src ? (node.src = node.src) : (node.srcdoc = node.srcdoc); } },
      goBack: function () {}, goForward: function () {}, stopLoading: function () {}, requestFocus: function () {}, clearCache: function () {},
    };
  });
  React.useEffect(function () {
    function listener(event) {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      if (event.data && typeof event.data.__previewWebView === 'string' && latest.current.onMessage) {
        latest.current.onMessage({ nativeEvent: { data: event.data.__previewWebView } });
      }
    }
    window.addEventListener('message', listener);
    return function () { window.removeEventListener('message', listener); };
  }, []);
  var source = props.source || {};
  var attributes = {
    ref: frame,
    title: props.accessibilityLabel || 'WebView ' + id,
    sandbox: 'allow-scripts allow-forms allow-popups' + (source.html ? '' : ' allow-same-origin'),
    style: { flex: 1, width: '100%', height: '100%', border: 0, display: 'block' },
    onLoad: function () {
      var current = latest.current;
      if (current.injectedJavaScript) inject(current.injectedJavaScript);
      if (current.onLoad) current.onLoad({ nativeEvent: {} });
      if (current.onLoadEnd) current.onLoadEnd({ nativeEvent: {} });
    },
  };
  if (source.html) {
    var before = props.injectedJavaScriptBeforeContentLoaded || '';
    attributes.srcDoc = '<script>' + BRIDGE + before + '</scr' + 'ipt>' + source.html;
  } else {
    attributes.src = source.uri || 'about:blank';
  }
  return React.createElement(View, { style: [{ flex: 1 }, props.style] }, React.createElement('iframe', attributes));
});

export default WebView;
`;

const VIRTUAL_MODULES = [
  { pattern: 'expo-router', file: EXPO_ROUTER_MOCK_FILE, build: () => EXPO_ROUTER_MOCK },
  { pattern: '@react-navigation', file: '__react_navigation.js', build: () => REACT_NAVIGATION_MOCK },
  { pattern: '@expo-google-fonts', file: '__google_fonts.js', build: (names) => buildGoogleFontsModule(names) },
  { pattern: 'react-native-chart-kit', file: '__chart_kit.js', build: () => CHART_KIT_MOCK },
  { pattern: 'react-native-safe-area-context', file: '__safe_area.js', build: () => SAFE_AREA_MOCK },
  { pattern: 'expo-linear-gradient', file: '__linear_gradient.js', build: () => LINEAR_GRADIENT_MOCK },
  { pattern: 'expo-status-bar', file: '__status_bar.js', build: () => STATUS_BAR_MOCK },
  { pattern: 'expo-haptics', file: '__haptics.js', build: () => HAPTICS_MOCK },
  { pattern: '@expo/vector-icons', file: '__vector_icons.js', build: () => VECTOR_ICONS_MODULE },
  { pattern: 'lucide-react-native', file: '__lucide_icons.js', build: buildLucideModule },
  { pattern: 'react-native-reanimated', file: '__reanimated.js', build: () => REANIMATED_MOCK },
  { pattern: 'react-native-svg', file: '__svg.js', build: () => SVG_MOCK },
  { pattern: 'expo-blur', file: '__blur.js', build: () => BLUR_MOCK },
  { pattern: 'expo-constants', file: '__constants.js', build: () => CONSTANTS_MOCK },
  { pattern: '@react-native-async-storage/async-storage', file: '__async_storage.js', build: () => ASYNC_STORAGE_MOCK },
  { pattern: 'expo-secure-store', file: '__secure_store.js', build: () => EXPO_SECURE_STORE_MOCK },
  { pattern: 'expo-image', file: '__expo_image.js', build: () => EXPO_IMAGE_MOCK },
  { pattern: 'expo-video', file: '__expo_video.js', build: () => EXPO_VIDEO_MOCK },
  { pattern: 'expo-audio', file: '__expo_audio.js', build: () => EXPO_AUDIO_MOCK },
  { pattern: 'react-native-gesture-handler', file: '__gesture_handler.js', build: () => GESTURE_HANDLER_MOCK },
  { pattern: 'expo-network', file: '__network.js', build: () => EXPO_NETWORK_MOCK },
  { pattern: 'expo-crypto', file: '__crypto.js', build: () => EXPO_CRYPTO_MOCK },
  { pattern: 'expo-sensors', file: '__sensors.js', build: () => EXPO_SENSORS_MOCK },
  { pattern: 'expo-image-picker', file: '__image_picker.js', build: () => EXPO_IMAGE_PICKER_MOCK },
  { pattern: 'expo-asset', file: '__expo_asset.js', build: () => EXPO_ASSET_MOCK },
  { pattern: 'expo-file-system', file: '__file_system.js', build: () => EXPO_FILE_SYSTEM_MOCK },
  { pattern: 'react-native-webview', file: '__webview.js', build: () => WEBVIEW_MOCK },
  { pattern: 'expo-font', file: '__expo_font.js', build: () => EXPO_FONT_MOCK },
  { pattern: 'expo-splash-screen', file: '__splash_screen.js', build: () => EXPO_SPLASH_SCREEN_MOCK },
  { pattern: 'expo-linking', file: '__linking.js', build: () => EXPO_LINKING_MOCK },
  { pattern: 'expo-clipboard', file: '__clipboard.js', build: () => EXPO_CLIPBOARD_MOCK },
  { pattern: 'expo-web-browser', file: '__web_browser.js', build: () => EXPO_WEB_BROWSER_MOCK },
  { pattern: 'expo-notifications', file: '__notifications.js', build: () => EXPO_NOTIFICATIONS_MOCK },
  { pattern: '@react-native-community/netinfo', file: '__netinfo.js', build: () => NETINFO_MOCK },
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Motif d'import d'un module mocké (specifier exact, sous-chemin éventuel capturé dans le groupe 2).
function buildModuleImportPattern(modules) {
  return new RegExp(
    `(['"])(${modules.map((module) => escapeRegex(module.pattern)).join('|')})(?:/[^'"]*)?\\1`,
    'g',
  );
}

const CORE_PACKAGES = new Set([
  'react',
  'react-dom',
  'react-native',
  'react-native-web',
  'next',
  'vite',
  'typescript',
  'tailwindcss',
  'postcss',
  'autoprefixer',
]);

const IMPORT_SPECIFIER_PATTERN = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*)(['"])([^'"\n]+)\1/g;

/** Nom du paquet npm d'un specifier (gère les scopes @scope/nom et les sous-chemins). */
function packageName(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * Paquets importés par le projet, exclus de npm et sans mock dédié : un mock générique sera généré.
 * Les paquets cœur (react, react-dom, react-native-web…) ne sont jamais concernés.
 */
/** Vrai si le paquet (ou un sous-chemin) est couvert par un mock dédié de VIRTUAL_MODULES. */
function isDedicatedPackage(name, dedicatedPatterns) {
  return dedicatedPatterns.some((pattern) => name === pattern || name.startsWith(`${pattern}/`));
}

/**
 * Mock des polices Google (@expo-google-fonts/*) : chaque nom importé devient une chaîne désignant
 * la famille. Sans fichier de police, expo-font la considère comme chargée et la police de secours s'applique.
 */
function buildGoogleFontsModule(names) {
  const declarations = names
    .filter((name) => VIRTUAL_IDENTIFIER.test(name) && name !== 'default')
    .map((name) => `export const ${name} = ${JSON.stringify(name)};`);
  return `${declarations.join('\n')}\nexport default {};\n`;
}

function collectExcludedImports(rawFiles, dedicatedPatterns) {
  const found = new Set();
  for (const [path, code] of Object.entries(rawFiles)) {
    if (!/\.(jsx?|tsx?)$/.test(path)) continue;
    for (const match of code.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      const name = packageName(match[2]);
      if (CORE_PACKAGES.has(name) || isDedicatedPackage(name, dedicatedPatterns)) continue;
      if (SKIPPED_DEPENDENCIES.has(name) || SKIPPED_DEPENDENCY_PATTERN.test(name)) found.add(name);
    }
  }
  return [...found];
}

function usesModule(rawFiles, pattern) {
  const specifier = new RegExp(`(['"])${escapeRegex(pattern)}(?:/[^'"]*)?\\1`);
  return Object.entries(rawFiles).some(
    ([path, code]) => /\.(jsx?|tsx?)$/.test(path) && specifier.test(code),
  );
}

/** Liste les noms importés explicitement depuis un module mocké (import { A, B } from ...). */
function collectNamedImports(rawFiles, pattern) {
  const names = new Set();
  const statement = new RegExp(
    `import\\s*(?:type\\s+)?\\{([^}]*)\\}\\s*from\\s*(['"])${escapeRegex(pattern)}(?:/[^'"]*)?\\2`,
    'g',
  );
  for (const [path, code] of Object.entries(rawFiles)) {
    if (!/\.(jsx?|tsx?)$/.test(path)) continue;
    for (const match of code.matchAll(statement)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (VIRTUAL_IDENTIFIER.test(name)) names.add(name);
      }
    }
  }
  // Imports en espace de noms (import * as X from ...) : chaque membre accédé X.membre devient un export.
  const namespace = new RegExp(
    `import\\s*\\*\\s*as\\s+([A-Za-z_$][\\w$]*)\\s+from\\s*(['"])${escapeRegex(pattern)}(?:/[^'"]*)?\\2`,
    'g',
  );
  for (const [path, code] of Object.entries(rawFiles)) {
    if (!/\.(jsx?|tsx?)$/.test(path)) continue;
    for (const match of code.matchAll(namespace)) {
      const local = escapeRegex(match[1]);
      for (const access of code.matchAll(new RegExp(`\\b${local}\\.([A-Za-z_$][\\w$]*)`, 'g'))) {
        if (access[1] !== 'default' && VIRTUAL_IDENTIFIER.test(access[1])) names.add(access[1]);
      }
    }
  }
  return [...names];
}

const ROUTE_EXCLUDE_PATTERN = /(^|\/)(_layout|\+not-found|\+html|\+native-intent)\.[jt]sx?$|(^|\/)api\//;

/** Écrans disponibles dans app/ (hors layouts, +not-found et routes API), pour le sélecteur d'aperçu. */
function listRoutes(rawFiles) {
  return Object.keys(rawFiles)
    .filter((path) => /^app\/.+\.(tsx|jsx|ts|js)$/.test(path) && !ROUTE_EXCLUDE_PATTERN.test(path.slice(4)))
    .sort((a, b) => a.localeCompare(b))
    .map((path) => ({ path, label: path.slice(4).replace(/\.(tsx|jsx|ts|js)$/, '') }));
}

/**
 * Trouve l'écran d'accueil Expo Router :
 * app/index.* d'abord, puis app/(tabs)/index.* ou app/(app)/index.*, puis tout écran .tsx/.jsx hors _layout et +not-found.
 */
function findRouterEntry(rawFiles) {
  const paths = Object.keys(rawFiles);
  const direct = ROUTER_INDEX_CANDIDATES.find((path) => rawFiles[path] !== undefined);
  if (direct) return direct;

  const groupRank = (path) => {
    const group = path.split('/')[1];
    if (group === '(tabs)') return 0;
    if (group === '(app)') return 1;
    return 2;
  };
  const grouped = paths
    .filter((path) => /^app\/\([^)]+\)\/index\.(tsx?|jsx?)$/.test(path))
    .sort((a, b) => groupRank(a) - groupRank(b) || a.localeCompare(b));
  if (grouped.length > 0) return grouped[0];

  return paths
    .filter((path) => /^app\/.+\.(tsx|jsx)$/.test(path) && !/(^|\/)(_layout|\+not-found)\.[jt]sx?$/.test(path))
    .sort((a, b) => a.localeCompare(b))[0];
}

/**
 * Lit la configuration des écrans d'un layout Stack par analyse statique du source :
 * headerShown et title par écran, headerShown par défaut. Le layout racine n'est jamais rendu,
 * seule cette configuration sert à l'en-tête des écrans.
 */
function staticStackConfig(source) {
  const config = { screens: {}, headerShown: undefined };
  if (typeof source !== 'string') return config;

  for (const match of source.matchAll(/<Stack\.Screen\b([\s\S]*?)\/>/g)) {
    const attributes = match[1];
    const name = /\bname\s*=\s*["']([^"']+)["']/.exec(attributes);
    if (!name) continue;
    const entry = {};
    const shown = /headerShown\s*:\s*(true|false)/.exec(attributes);
    if (shown) entry.headerShown = shown[1] === 'true';
    const title = /\btitle\s*:\s*["']([^"']+)["']/.exec(attributes);
    if (title) entry.title = title[1];
    config.screens[name[1]] = entry;
  }

  const stackTag = /<Stack\b(?!\.)[^>]*?screenOptions\s*=\s*\{\{([^}]*)\}\}/.exec(source);
  if (stackTag) {
    const shown = /headerShown\s*:\s*(true|false)/.exec(stackTag[1]);
    if (shown) config.headerShown = shown[1] === 'true';
  }
  return config;
}

/**
 * Table de navigation pour Expo Router : chaque écran de app/ avec son motif d'URL,
 * les layouts de groupe rendus (ex. (tabs)/_layout) et la configuration du layout racine.
 */
function buildRouterTable(rawFiles, entryPath) {
  const appFiles = Object.keys(rawFiles).filter((path) => /^app\/.+\.(tsx|jsx|ts|js)$/.test(path));

  const layoutByDir = {};
  for (const path of appFiles) {
    if (!/(^|\/)_layout\.[jt]sx?$/.test(path)) continue;
    const relative = path.slice(4);
    const dir = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '';
    layoutByDir[dir] = path;
  }

  const routes = appFiles
    .filter((path) => !ROUTE_EXCLUDE_PATTERN.test(path.slice(4)))
    .sort((a, b) => a.localeCompare(b))
    .map((path) => {
      const key = path.slice(4).replace(/\.(tsx|jsx|ts|js)$/, '');
      const segments = key.split('/');
      const base = segments[segments.length - 1];
      const dir = segments.slice(0, -1).join('/');

      const urlSegments = segments.filter((segment) => !(segment.startsWith('(') && segment.endsWith(')')));
      if (urlSegments[urlSegments.length - 1] === 'index') urlSegments.pop();

      const pattern = urlSegments.map((segment) => {
        const optionalCatchAll = /^\[\[\.\.\.([^\]]+)\]\]$/.exec(segment);
        if (optionalCatchAll) return { t: 'cat', n: optionalCatchAll[1], opt: true };
        const catchAll = /^\[\.\.\.([^\]]+)\]$/.exec(segment);
        if (catchAll) return { t: 'cat', n: catchAll[1], opt: false };
        const dynamic = /^\[([^\]]+)\]$/.exec(segment);
        if (dynamic) return { t: 'dyn', n: dynamic[1] };
        return { t: 'st', v: segment };
      });

      const dirParts = dir ? dir.split('/') : [];
      const layoutDirs = [];
      for (let depth = 1; depth <= dirParts.length; depth += 1) {
        const ancestor = dirParts.slice(0, depth).join('/');
        if (layoutByDir[ancestor] !== undefined) layoutDirs.push(ancestor);
      }

      return {
        key,
        dir,
        base,
        href: `/${urlSegments.join('/')}`,
        pattern,
        layoutDirs,
        file: path,
      };
    });

  const layouts = {};
  for (const [dir, path] of Object.entries(layoutByDir)) {
    if (dir === '') continue;
    layouts[dir] = { file: path, stack: staticStackConfig(rawFiles[path]) };
  }

  const routeFor = (path) => routes.find((route) => route.file === path);
  // Une route dynamique n'a pas de valeur de paramètre au démarrage : on privilégie une route statique.
  const isStaticRoute = (route) => route.pattern.every((segment) => segment.t === 'st');
  const requestedRoute = routeFor(entryPath) ?? routeFor(findRouterEntry(rawFiles));
  const initialRoute =
    requestedRoute && isStaticRoute(requestedRoute)
      ? requestedRoute
      : (routes.find(isStaticRoute) ?? requestedRoute ?? routes[0]);

  return {
    routes,
    layouts,
    rootLayoutFile: layoutByDir[''] ?? null,
    rootStack: staticStackConfig(layoutByDir[''] ? rawFiles[layoutByDir['']] : undefined),
    initial: initialRoute ? initialRoute.href : '/',
  };
}

/**
 * Code généré pour le shell Expo Router : imports des écrans et layouts, table de routes
 * et élément rendu. Tous les écrans sont importés au démarrage pour que la navigation soit complète.
 */
function buildRouterSetup(routerTable, runRootLayout) {
  // Chargement différé : chaque écran est un import() évalué au premier rendu de sa route.
  const loaderFor = (file) => `() => import(${JSON.stringify(`./${stripExtension(file)}`)})`;

  const routeLines = routerTable.routes.map(
    (route) =>
      `    { key: ${JSON.stringify(route.key)}, dir: ${JSON.stringify(route.dir)}, base: ${JSON.stringify(route.base)}, href: ${JSON.stringify(route.href)}, pattern: ${JSON.stringify(route.pattern)}, layoutDirs: ${JSON.stringify(route.layoutDirs)}, load: ${loaderFor(route.file)} },`,
  );
  const layoutLines = Object.entries(routerTable.layouts).map(
    ([dir, layout]) =>
      `    ${JSON.stringify(dir)}: { stack: ${JSON.stringify(layout.stack)}, load: ${loaderFor(layout.file)} },`,
  );

  return {
    imports: "import { PreviewRootShell, PreviewRouterShell, configurePreviewRouter } from './__expo_router.js';",
    body: `configurePreviewRouter({
  initial: ${JSON.stringify(routerTable.initial)},
  rootStack: ${JSON.stringify(routerTable.rootStack)},
  rootLayout: ${runRootLayout ? loaderFor(routerTable.rootLayoutFile) : 'null'},
  routes: [
${routeLines.join('\n')}
  ],
  layouts: {
${layoutLines.join('\n')}
  },
});`,
    element: '<PreviewRouterShell />',
    runRootLayout,
  };
}

function filePriority(path) {
  const rule = PRIORITY_RULES.find(([, pattern]) => pattern.test(path));
  return rule ? rule[0] : 4;
}

/** Trie par priorité puis applique la limite de fichiers. */
function prioritize(paths, limit) {
  return [...paths]
    .sort((a, b) => filePriority(a) - filePriority(b) || a.localeCompare(b))
    .slice(0, limit);
}

/**
 * Choisit le dossier applicatif à partir des package.json trouvés (profondeur ≤ 2).
 * La racine l'emporte si elle contient une application ; sinon le sous-dossier le plus proche,
 * Expo prioritaire à profondeur égale. Retourne '' pour la racine, 'expo/' pour un sous-dossier.
 */
function selectAppRoot(packageFiles) {
  const candidates = [];
  for (const [path, text] of Object.entries(packageFiles)) {
    const prefix = path.slice(0, path.length - 'package.json'.length);
    const depth = prefix.split('/').filter(Boolean).length;
    if (depth > 2) continue;
    let pkg;
    try {
      pkg = JSON.parse(text);
    } catch {
      continue;
    }
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) continue;
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (!APP_ROOT_FRAMEWORKS.some((name) => name in deps)) continue;
    candidates.push({
      prefix,
      depth,
      expo: Boolean(deps.expo || deps['expo-router'] || deps['react-native']),
    });
  }
  candidates.sort((a, b) => a.depth - b.depth || Number(b.expo) - Number(a.expo));
  return candidates[0]?.prefix ?? '';
}

/** Lit les package.json candidats via readText et détermine le dossier applicatif. */
async function resolveAppRoot(paths, readText) {
  const packageFiles = {};
  for (const path of paths) {
    if (!/(^|\/)package\.json$/.test(path) || path.split('/').length > 3) continue;
    try {
      packageFiles[path] = await readText(path);
    } catch {
      // Un package.json illisible est simplement ignoré.
    }
  }
  return selectAppRoot(packageFiles);
}

/** Ne garde que les chemins du dossier applicatif, exprimés relativement à celui-ci. */
function scopePaths(paths, appRoot) {
  return paths
    .filter((path) => path.startsWith(appRoot))
    .map((path) => path.slice(appRoot.length));
}

function stripExtension(path) {
  return path.replace(/\.(jsx?|tsx?)$/, '');
}

function detectZipRoot(names) {
  const first = names[0].split('/')[0];
  return names.every((name) => name.startsWith(`${first}/`)) ? `${first}/` : '';
}

function parseGithubUrl(input) {
  const match = input
    .trim()
    .match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  return match ? { owner: match[1], repo: match[2] } : null;
}

async function githubJson(url) {
  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
  } catch {
    throw new ImportError(
      'NETWORK',
      'GitHub est injoignable : vérifiez votre connexion ou désactivez le bloqueur de contenu, puis réessayez.',
    );
  }
  if (response.status === 404) throw new ImportError('NOT_FOUND', 'Ressource introuvable.');
  if (
    response.status === 429 ||
    (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
  ) {
    throw new ImportError(
      'RATE_LIMIT',
      "Limite de l'API GitHub atteinte (60 requêtes/heure sans authentification). Utilisez l'import ZIP à la place.",
    );
  }
  if (!response.ok) throw new ImportError('HTTP', `Erreur GitHub (HTTP ${response.status}).`);
  return response.json();
}

/* ============================================================================
 * Imports : ZIP et GitHub
 * ========================================================================== */

const MIME_BY_EXTENSION = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  html: 'text/html',
  mp4: 'video/mp4',
  webm: 'video/webm',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

/** Taille maximale d'un asset binaire : polices jusqu'à 4 Mo, images jusqu'à 1,5 Mo. */
function maxBinaryBytes(path) {
  if (FONT_FILE_PATTERN.test(path)) return MAX_FONT_BYTES;
  if (MODEL_FILE_PATTERN.test(path)) return MAX_MODEL_BYTES;
  if (MEDIA_FILE_PATTERN.test(path)) return MAX_MEDIA_BYTES;
  return MAX_IMAGE_BYTES;
}

function imageMime(path) {
  const extension = path.split('.').pop().toLowerCase();
  return MIME_BY_EXTENSION[extension] || 'application/octet-stream';
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function importFromGithub(input, onStatus) {
  const parsed = parseGithubUrl(input);
  if (!parsed) {
    throw new ImportError('INVALID_URL', 'URL invalide. Format attendu : https://github.com/utilisateur/depot');
  }
  const { owner, repo } = parsed;

  let tree = null;
  let branch = null;
  for (const candidate of ['main', 'master']) {
    onStatus(`Lecture de l'arborescence (${candidate})…`);
    try {
      tree = await githubJson(`https://api.github.com/repos/${owner}/${repo}/git/trees/${candidate}?recursive=1`);
      branch = candidate;
      break;
    } catch (err) {
      if (err.code !== 'NOT_FOUND') throw err;
    }
  }

  if (!tree) {
    throw new ImportError(
      'NOT_FOUND',
      'Dépôt introuvable ou privé. Seuls les dépôts publics sont accessibles sans authentification.',
    );
  }

  const blobNodes = tree.tree.filter((node) => node.type === 'blob' && !isIgnoredPath(node.path));
  const blobPaths = blobNodes
    .filter((node) => !BINARY_ASSET_PATTERN.test(node.path) && (node.size ?? 0) <= MAX_FILE_BYTES)
    .map((node) => node.path);
  const imagePaths = blobNodes
    .filter((node) => BINARY_ASSET_PATTERN.test(node.path) && (node.size ?? 0) <= maxBinaryBytes(node.path))
    .map((node) => node.path);

  const rawUrl = (path) =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const readRaw = async (path) => {
    const response = await fetch(rawUrl(path));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  };

  // Détection du dossier applicatif (racine ou sous-dossier type expo/), puis tri par priorité et limite.
  const appRoot = await resolveAppRoot(blobPaths, readRaw);
  if (appRoot) onStatus(`Dossier applicatif détecté : ${appRoot}`);
  const candidates = prioritize(scopePaths(blobPaths, appRoot), MAX_FILES).map((key) => ({
    key,
    path: `${appRoot}${key}`,
  }));

  if (candidates.length === 0) {
    throw new ImportError('NO_FILES', 'Aucun fichier de code exploitable dans ce dépôt.');
  }

  const files = {};
  let processed = 0;
  let failed = 0;
  const dropped = scopePaths(blobPaths, appRoot).length - candidates.length;

  for (let i = 0; i < candidates.length; i += FETCH_CONCURRENCY) {
    await Promise.all(
      candidates.slice(i, i + FETCH_CONCURRENCY).map(async (node) => {
        try {
          const encodedPath = node.path.split('/').map(encodeURIComponent).join('/');
          const response = await fetch(
            `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encodedPath}`,
          );
          if (response.ok) files[node.key] = await response.text();
          else failed += 1;
        } catch {
          // Une erreur réseau ponctuelle sur un fichier ne doit pas bloquer tout l'import, mais elle est signalée.
          failed += 1;
        } finally {
          processed += 1;
          onStatus(`Téléchargement des fichiers ${processed}/${candidates.length}…`);
        }
      }),
    );
  }

  // Images locales (≤ 300 Ko) : converties en Data URL et stockées comme des fichiers du projet.
  const imageSizes = new Map(blobNodes.map((node) => [node.path, node.size ?? 0]));
  const assetKeys = [];
  let assetBudget = TOTAL_ASSET_BYTES;
  for (const key of scopePaths(imagePaths, appRoot)) {
    const size = imageSizes.get(`${appRoot}${key}`) ?? 0;
    if (assetKeys.length >= MAX_ASSETS || size > assetBudget) continue;
    assetBudget -= size;
    assetKeys.push(key);
  }
  await Promise.all(
    assetKeys.map(async (key) => {
      try {
        const encodedPath = `${appRoot}${key}`.split('/').map(encodeURIComponent).join('/');
        const response = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encodedPath}`);
        if (response.ok) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          files[key] = `data:${imageMime(key)};base64,${bytesToBase64(bytes)}`;
        }
      } catch {
        // Image ponctuellement indisponible : ignorée sans bloquer l'import.
      }
    }),
  );

  return {
    files,
    label: `${owner}/${repo}${appRoot ? `/${appRoot.slice(0, -1)}` : ''}`,
    truncated: Boolean(tree.truncated),
    appRoot,
    failed,
    dropped,
  };
}

/* ============================================================================
 * Construction du projet Sandpack
 * ========================================================================== */

/** Chemin relatif depuis un fichier source vers un fichier situé à la racine du projet. */
function relativeToRoot(filePath, target) {
  const depth = filePath.split('/').length - 1;
  return depth > 0 ? `${'../'.repeat(depth)}${target}` : `./${target}`;
}

const RESOLVE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

// Imports et require/import() avec alias @/ ou ~/ (les sous-chemins sont capturés dans la groupe 3).
const ALIAS_IMPORT_PATTERN = /(\bfrom\s*|\brequire\(\s*|\bimport\s*\(\s*|\bimport\s+)(['"])[@~]\/([^'"]+)\2/g;

/** Chemin relatif (sans ./ ni ../ superflus) depuis un fichier source vers un chemin cible de la racine Sandpack. */
function relativeFrom(fromFile, toPath) {
  const fromDir = fromFile.split('/').slice(0, -1);
  const toParts = toPath.split('/');
  let common = 0;
  while (common < fromDir.length && common < toParts.length - 1 && fromDir[common] === toParts[common]) {
    common += 1;
  }
  const ups = fromDir.length - common;
  const rest = toParts.slice(common).join('/');
  return ups > 0 ? `${'../'.repeat(ups)}${rest}` : `./${rest}`;
}

/**
 * Résout un chemin d'alias (sans préfixe) vers un fichier réel du projet :
 * fichier exact, fichier avec extension, puis dossier avec index. Cherche à la racine puis dans src/.
 */
function resolveModuleTarget(base, rawFiles) {
  const clean = base.replace(/\/+$/, '');
  for (const root of ['', 'src/']) {
    const stem = `${root}${clean}`;
    if (rawFiles[stem] !== undefined) return stem;
    if (RESOLVE_EXTENSIONS.some((ext) => rawFiles[`${stem}${ext}`] !== undefined)) return stem;
    if (RESOLVE_EXTENSIONS.some((ext) => rawFiles[`${stem}/index${ext}`] !== undefined)) return `${stem}/index`;
  }
  return null;
}

/** Réécrit les imports @/ et ~/ en chemins relatifs valides depuis le fichier courant. */
function rewriteAliasImports(code, filePath, rawFiles) {
  return code.replace(ALIAS_IMPORT_PATTERN, (match, prefix, quote, base) => {
    const target = resolveModuleTarget(base, rawFiles);
    if (!target) return match;
    return `${prefix}${quote}${relativeFrom(filePath, target)}${quote}`;
  });
}

// Imports depuis cdn.jsdelivr.net/npm/<paquet>@<version>/<chemin>(/+esm) : réécrits en imports npm.
const CDN_IMPORT_PATTERN = /(['"])https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[^/@'"]+\/)?[^/@'"]+)@([^/'"]+)((?:\/[^'"]*?)?)(?:\/\+esm)?\1/g;

function collectCdnPackages(rawFiles) {
  const found = {};
  for (const [path, code] of Object.entries(rawFiles)) {
    if (!/\.(jsx?|tsx?)$/.test(path)) continue;
    for (const match of code.matchAll(CDN_IMPORT_PATTERN)) {
      // Paquets exclus (TensorFlow, natifs) : pas de dépendance, ils deviennent des mocks.
      if (SKIPPED_DEPENDENCIES.has(match[2]) || SKIPPED_DEPENDENCY_PATTERN.test(match[2])) continue;
      found[match[2]] = match[3];
    }
  }
  return found;
}

function rewriteCdnImports(code) {
  return code.replace(CDN_IMPORT_PATTERN, (_, quote, pkg, version, subpath) => `${quote}${pkg}${subpath}${quote}`);
}

const ASSET_EXTENSIONS = 'png|jpe?g|webp|gif|svg|mp4|mov|webm|m4a|mp3|wav|ttf|otf|woff2?|html|bin|glb|gltf|fbx|obj|hdr|ktx2';
const ASSET_REQUIRE_PATTERN = new RegExp(`\\brequire\\(\\s*(['"])((?:[@~]\\/|\\.{1,2}\\/)[^'"]+\\.(?:${ASSET_EXTENSIONS}))\\1\\s*\\)`, 'gi');
const ASSET_IMPORT_PATTERN = new RegExp(`(\\bfrom\\s*|\\bimport\\s+)(['"])((?:[@~]\\/|\\.{1,2}\\/)[^'"]+\\.(?:${ASSET_EXTENSIONS}))\\2`, 'gi');

// Placeholders non cassants : jamais d'erreur de résolution pour un asset absent, trop lourd ou non supporté.
const PLACEHOLDER_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const SVG_PLACEHOLDER_MODULE = `import React from 'react';
export default function SvgPlaceholder(props) {
  return React.createElement('div', { style: Object.assign({ width: props.width || 24, height: props.height || 24, background: 'rgba(148, 163, 184, 0.2)', borderRadius: 4 }, props.style) });
}
`;

/** Code du module d'un asset : SVG rendu comme composant <img>, autres images comme Data URL. */
function assetModuleCode(path, dataUrl) {
  if (/\.svg$/i.test(path)) {
    return `import React from 'react';
export default function SvgAsset(props) {
  return React.createElement('img', { src: ${JSON.stringify(dataUrl)}, alt: '', width: props.width, height: props.height, style: props.style });
}
`;
  }
  return `export default ${JSON.stringify(dataUrl)};\n`;
}

/** Chemin normalisé (sans préfixe) d'un specifier relatif depuis un fichier source. */
function joinRelative(fromFile, specifier) {
  const parts = fromFile.split('/').slice(0, -1);
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

function assetModuleFor(filePath, specifier, assetModuleOf, missing) {
  let target;
  if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
    const base = specifier.slice(2);
    target = ['', 'src/'].map((root) => `${root}${base}`).find((path) => assetModuleOf[path] !== undefined);
  } else {
    target = joinRelative(filePath, specifier);
  }
  if (target && assetModuleOf[target] !== undefined) return assetModuleOf[target];
  missing.add(specifier);
  return /\.svg$/i.test(specifier) ? '__asset_placeholder_svg.js' : '__asset_placeholder.js';
}

/** Réécrit require('x.png') (valeur par défaut = Data URL) et import logo from 'x.png' vers les modules assets. */
function rewriteAssetImports(code, filePath, assetModuleOf, missing) {
  return code
    .replace(ASSET_REQUIRE_PATTERN, (_, quote, specifier) => {
      const file = assetModuleFor(filePath, specifier, assetModuleOf, missing);
      return `(require(${quote}${relativeToRoot(filePath, file)}${quote}).default)`;
    })
    .replace(ASSET_IMPORT_PATTERN, (_, prefix, quote, specifier) => {
      const file = assetModuleFor(filePath, specifier, assetModuleOf, missing);
      return `${prefix}${quote}${relativeToRoot(filePath, file)}${quote}`;
    });
}

/**
 * React Navigation : un écran importé et utilisé uniquement dans component={Ecran} est chargé à la demande,
 * pour qu'une erreur à l'initialisation de son module reste cantonnée à cet écran.
 */
function lazifyNavigatorScreens(code) {
  if (!/from\s*(['"])@react-navigation\//.test(code)) return code;
  const isScreenOnly = (name) => {
    const pattern = escapeRegex(name);
    const total = [...code.matchAll(new RegExp(`(?<![\\w$.])${pattern}(?![\\w$])`, 'g'))].length;
    const asComponent = [...code.matchAll(new RegExp(`\\bcomponent\\s*=\\s*\\{\\s*${pattern}\\s*\\}`, 'g'))].length;
    // Une occurrence est l'import ; un nom identique au composant peut aussi être le nom de route entre guillemets.
    const quoted = [...code.matchAll(new RegExp(`(['"\`])${pattern}\\1`, 'g'))].length;
    const inPath = [...code.matchAll(new RegExp(`from\\s*(['"])[^'"]*/${pattern}\\1`, 'g'))].length;
    return asComponent > 0 && total - quoted - inPath === asComponent + 1;
  };
  let used = false;
  const lazy = (name, specifier, exported) => {
    used = true;
    return `const ${name} = __previewLazyScreen(() => import(${JSON.stringify(specifier)}), ${JSON.stringify(exported)});`;
  };
  const output = code
    .replace(/^import\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])((?:\.{1,2}|@|~)\/[^'"]+)\2;?/gm, (statement, name, _, specifier) =>
      isScreenOnly(name) ? lazy(name, specifier, 'default') : statement,
    )
    .replace(/^import\s*\{([^}]*)\}\s*from\s*(['"])((?:\.{1,2}|@|~)\/[^'"]+)\2;?/gm, (statement, list, _, specifier) => {
      const names = list.split(',').map((item) => item.trim()).filter(Boolean);
      if (names.length === 0 || !names.every((name) => /^[A-Za-z_$][\w$]*$/.test(name) && isScreenOnly(name))) return statement;
      return names.map((name) => lazy(name, specifier, name)).join(' ');
    });
  return used ? `import { __previewLazyScreen } from '@react-navigation/native';\n${output}` : code;
}

function rewriteSource(code, isExpo, filePath, rawFiles, modules, assetModuleOf, missingAssets) {
  // Alias @/ et ~/ d'abord, puis modules mockés : chemin relatif calculé selon la profondeur du fichier dans Sandpack.
  const importPattern = buildModuleImportPattern(modules);
  let output = rewriteAliasImports(rewriteAssetImports(rewriteCdnImports(lazifyNavigatorScreens(code)), filePath, assetModuleOf, missingAssets), filePath, rawFiles).replace(
    importPattern,
    (_, quote, specifier) => {
      const target = modules.find((module) => module.pattern === specifier).file;
      return `${quote}${relativeToRoot(filePath, target)}${quote}`;
    },
  );
  // Redirections vers la connexion : prises en charge par __previewNavigate (fenêtre dédiée).
  output = output
    .replace(/(?<![\w$.])(?:window\.|globalThis\.)?location\.assign\(/g, 'globalThis.__previewNavigate(')
    .replace(/(?<![\w$.])window\.location\.href\s*=(?!=)\s*([^;\n]+);/g, 'globalThis.__previewNavigate($1);');
  if (isExpo) {
    // SafeAreaView de react-native : remplacé par la version qui connaît l'encoche du cadre.
    output = output.replace(/import\s*\{([^}]*)\}\s*from\s*(['"])react-native\2/g, (statement, list, quote) => {
      const names = list.split(',').map((item) => item.trim()).filter(Boolean);
      const safe = names.filter((name) => /^SafeAreaView\b/.test(name));
      if (safe.length === 0) return statement;
      const others = names.filter((name) => !safe.includes(name));
      const target = `${quote}${relativeToRoot(filePath, '__safe_area.js')}${quote}`;
      return `import { ${others.join(', ')} } from ${quote}react-native${quote}; import { ${safe.join(', ')} } from ${target}`;
    });
    output = output.replace(/(['"])react-native\1/g, '$1react-native-web$1');
  }
  // Contextes sans valeur par défaut : un Provider manquant renvoie un objet tolérant au lieu de undefined.
  output = output.replace(
    /\bcreateContext\s*(<[^>]*>)?\s*\(\s*(?:undefined|null)?\s*\)/g,
    (_, generic) => `createContext${generic || ''}(globalThis.__previewContextDefault())`,
  );
  // Points d'entrée natifs (registerRootComponent / AppRegistry) : l'appel devient une fonction neutre.
  // Remplacer seulement l'appel (et non la ligne) garde le code valide quand les arguments sont sur plusieurs lignes.
  return output.replace(/\b(?:AppRegistry\s*\.\s*registerComponent|registerRootComponent)\s*\(/g, '(() => undefined)(');
}

const NETINFO_MOCK = `const state = { type: 'wifi', isConnected: true, isInternetReachable: true, isWifiEnabled: true, details: null };

function fetchState() {
  return Promise.resolve(Object.assign({}, state));
}

export function addEventListener() {
  return function unsubscribe() {};
}

export function useNetInfo() {
  return Object.assign({}, state);
}

export function refresh() {
  return fetchState();
}

const NetInfo = { fetch: fetchState, addEventListener: addEventListener, useNetInfo: useNetInfo, refresh: refresh };

export default NetInfo;
`;

const EXPO_NOTIFICATIONS_MOCK = `export const SchedulableTriggerInputTypes = { DATE: 'date', CALENDAR: 'calendar', TIME_INTERVAL: 'timeInterval', DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' };
export const AndroidImportance = { UNKNOWN: 0, UNSPECIFIED: 0, NONE: 1, MIN: 2, LOW: 3, DEFAULT: 4, HIGH: 5, MAX: 5 };
export const AndroidNotificationPriority = { DEFAULT: 'default', HIGH: 'high', LOW: 'low', MAX: 'max', MIN: 'min' };
export const PermissionStatus = { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' };

function permission() {
  return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
}

let notificationSequence = 0;
let notificationHandler = null;

export function setNotificationHandler(handler) {
  notificationHandler = handler;
  return undefined;
}

export function getNotificationHandler() {
  return notificationHandler;
}

export function getPermissionsAsync() {
  return Promise.resolve(permission());
}

export function requestPermissionsAsync() {
  return Promise.resolve(permission());
}

export function scheduleNotificationAsync() {
  notificationSequence += 1;
  return Promise.resolve('preview-notification-' + notificationSequence);
}

export function cancelScheduledNotificationAsync() {
  return Promise.resolve();
}

export function cancelAllScheduledNotificationsAsync() {
  return Promise.resolve();
}

export function getAllScheduledNotificationsAsync() {
  return Promise.resolve([]);
}

export function getNextTriggerDateAsync() {
  return Promise.resolve(null);
}

export function getPresentedNotificationsAsync() {
  return Promise.resolve([]);
}

export function dismissNotificationAsync() {
  return Promise.resolve();
}

export function dismissAllNotificationsAsync() {
  return Promise.resolve();
}

export function addNotificationReceivedListener() {
  return { remove: function () {} };
}

export function addNotificationResponseReceivedListener() {
  return { remove: function () {} };
}

export function removeNotificationSubscription() {}

export function getLastNotificationResponse() {
  return null;
}

export function getLastNotificationResponseAsync() {
  return Promise.resolve(null);
}

export function setNotificationChannelAsync(id, channel) {
  return Promise.resolve(Object.assign({ id: id }, channel || {}));
}

export function deleteNotificationChannelAsync() {
  return Promise.resolve();
}

export function getNotificationChannelsAsync() {
  return Promise.resolve([]);
}

export function setBadgeCountAsync() {
  return Promise.resolve(true);
}

export function getBadgeCountAsync() {
  return Promise.resolve(0);
}

export function getExpoPushTokenAsync() {
  return Promise.resolve({ type: 'expo', data: 'ExponentPushToken[preview]' });
}

export function getDevicePushTokenAsync() {
  return Promise.resolve({ type: 'web', data: '' });
}

export function registerTaskAsync() {
  return Promise.resolve();
}

export function unregisterTaskAsync() {
  return Promise.resolve();
}

export function useLastNotificationResponse() {
  return null;
}

const Notifications = {
  AndroidImportance: AndroidImportance,
  AndroidNotificationPriority: AndroidNotificationPriority,
  PermissionStatus: PermissionStatus,
  setNotificationHandler: setNotificationHandler,
  getNotificationHandler: getNotificationHandler,
  getPermissionsAsync: getPermissionsAsync,
  requestPermissionsAsync: requestPermissionsAsync,
  scheduleNotificationAsync: scheduleNotificationAsync,
  cancelScheduledNotificationAsync: cancelScheduledNotificationAsync,
  cancelAllScheduledNotificationsAsync: cancelAllScheduledNotificationsAsync,
  getAllScheduledNotificationsAsync: getAllScheduledNotificationsAsync,
  getNextTriggerDateAsync: getNextTriggerDateAsync,
  getPresentedNotificationsAsync: getPresentedNotificationsAsync,
  dismissNotificationAsync: dismissNotificationAsync,
  dismissAllNotificationsAsync: dismissAllNotificationsAsync,
  addNotificationReceivedListener: addNotificationReceivedListener,
  addNotificationResponseReceivedListener: addNotificationResponseReceivedListener,
  removeNotificationSubscription: removeNotificationSubscription,
  getLastNotificationResponse: getLastNotificationResponse,
  getLastNotificationResponseAsync: getLastNotificationResponseAsync,
  setNotificationChannelAsync: setNotificationChannelAsync,
  deleteNotificationChannelAsync: deleteNotificationChannelAsync,
  getNotificationChannelsAsync: getNotificationChannelsAsync,
  setBadgeCountAsync: setBadgeCountAsync,
  getBadgeCountAsync: getBadgeCountAsync,
  getExpoPushTokenAsync: getExpoPushTokenAsync,
  getDevicePushTokenAsync: getDevicePushTokenAsync,
  registerTaskAsync: registerTaskAsync,
  unregisterTaskAsync: unregisterTaskAsync,
  useLastNotificationResponse: useLastNotificationResponse,
};

export default Notifications;
`;

// Error boundary de l'aperçu : affiche le message et la pile au lieu d'un écran blanc.
const PREVIEW_ERROR_BOUNDARY = `class PreviewErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, componentStack: '' };
  }

  static getDerivedStateFromError(error) {
    return { error: error };
  }

  componentDidCatch(error, info) {
    this.setState({ error: error, componentStack: info && info.componentStack ? info.componentStack : '' });
  }

  render() {
    const error = this.state.error;
    if (!error) return this.props.children;
    const message = error && error.message ? error.message : String(error);
    const stack = error && error.stack ? error.stack : '';
    return (
      <div style={{ minHeight: '100vh', boxSizing: 'border-box', padding: 16, background: '#0b0b0f', color: '#fecaca', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, lineHeight: 1.5, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        <div style={{ color: '#f87171', fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Erreur d'exécution dans l'aperçu</div>
        <div style={{ color: '#ffffff', marginBottom: 12 }}>{message}</div>
        <div style={{ color: '#fca5a5', marginBottom: 6 }}>Pile d'appel</div>
        <div>{stack}</div>
        <div style={{ color: '#fca5a5', margin: '12px 0 6px' }}>Composants</div>
        <div>{this.state.componentStack}</div>
      </div>
    );
  }
}`;

const PREVIEW_TEST_FILE = /(^|\/)(__tests__|__mocks__|tests?)\/|\.(test|spec)\.[jt]sx?$/;
const PREVIEW_PROVIDER_EXPORTS = [
  { regex: /export\s+(?:const|function|class)\s+([A-Za-z_$][\w$]*Provider)\b/g, isDefault: false },
  { regex: /export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*Provider)\b/g, isDefault: true },
  { regex: /export\s+default\s+([A-Za-z_$][\w$]*Provider)\b\s*;?/g, isDefault: true },
];

/** Providers exportés par un fichier : nommés, export default, ou via export { ... as XProvider }. */
function findProviderExports(code) {
  const exports = [];
  for (const { regex, isDefault } of PREVIEW_PROVIDER_EXPORTS) {
    for (const match of code.matchAll(regex)) {
      exports.push({ name: match[1], isDefault });
    }
  }
  for (const match of code.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const exported = part.trim().split(/\s+as\s+/).pop();
      if (exported && /Provider$/.test(exported)) exports.push({ name: exported, isDefault: false });
    }
  }
  return exports;
}

/** Tous les composants *Provider exportés par le projet (hors tests), sans doublon. */
function collectProviderCandidates(rawFiles) {
  const candidates = [];
  for (const [path, code] of Object.entries(rawFiles)) {
    if (!/\.(jsx?|tsx?)$/.test(path) || PREVIEW_TEST_FILE.test(path)) continue;
    for (const provider of findProviderExports(code)) {
      candidates.push({ ...provider, path });
    }
  }
  return candidates;
}

/** Ordre strict du plus externe au plus interne. Tout Provider non listé (Dialog, Modal, Toast…) reste en dernier. */
const PREVIEW_PROVIDER_ORDER = [
  /^QueryClientProvider$/,
  /^SafeAreaProvider$/,
  /(Language|I18n|Locale)Provider$/,
  /ThemeProvider$/,
  /(Auth|Session)Provider$/,
  /(Profile|User)Provider$/,
  /NotificationProvider$/,
];

function providerRank(name) {
  const index = PREVIEW_PROVIDER_ORDER.findIndex((pattern) => pattern.test(name));
  return index === -1 ? PREVIEW_PROVIDER_ORDER.length : index;
}

/** Résout un chemin sans extension vers un fichier du projet (exact, extension, puis dossier index). */
function resolveExactStem(stem, rawFiles) {
  if (rawFiles[stem] !== undefined) return stripExtension(stem);
  if (RESOLVE_EXTENSIONS.some((ext) => rawFiles[`${stem}${ext}`] !== undefined)) return stem;
  if (RESOLVE_EXTENSIONS.some((ext) => rawFiles[`${stem}/index${ext}`] !== undefined)) return `${stem}/index`;
  return null;
}

/** Chemin d'import (depuis la racine Sandpack) d'un import de app/_layout : alias, relatif ou paquet déclaré. */
function resolveLayoutImport(fromFile, specifier, rawFiles, dependencies) {
  if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
    const stem = resolveModuleTarget(specifier.slice(2), rawFiles);
    return stem ? `./${stem}` : null;
  }
  if (specifier.startsWith('.')) {
    const parts = fromFile.split('/').slice(0, -1);
    for (const segment of specifier.split('/')) {
      if (segment === '' || segment === '.') continue;
      if (segment === '..') parts.pop();
      else parts.push(segment);
    }
    const stem = resolveExactStem(parts.join('/'), rawFiles);
    return stem ? `./${stem}` : null;
  }
  return dependencies[packageName(specifier)] !== undefined ? specifier : null;
}

/** Providers entourant l'app, dans l'ordre réel de app/_layout (premier tag = le plus externe). */
function readLayoutProviders(rawFiles, dependencies) {
  const layoutPath = ['app/_layout.tsx', 'app/_layout.jsx'].find((path) => rawFiles[path] !== undefined);
  if (!layoutPath) return [];
  const code = rawFiles[layoutPath];
  const imports = new Map();
  for (const match of code.matchAll(/import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2/g)) {
    const clause = match[1];
    if (/^type\s/.test(clause)) continue;
    const importPath = resolveLayoutImport(layoutPath, match[3], rawFiles, dependencies);
    if (!importPath) continue;
    for (const named of clause.matchAll(/\{([^}]*)\}/g)) {
      for (const part of named[1].split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const [imported, local] = trimmed.split(/\s+as\s+/).map((item) => item.trim());
        imports.set(local || imported, { name: imported, isDefault: false, importPath });
      }
    }
    const defaultName = clause.replace(/\{[^}]*\}/g, '').replace(/\*\s+as\s+[\w$]+/, '').replace(/,/g, '').trim();
    if (/^[A-Za-z_$][\w$]*$/.test(defaultName)) {
      imports.set(defaultName, { name: defaultName, isDefault: true, importPath });
    }
  }
  const ordered = [];
  for (const match of code.matchAll(/<([A-Za-z_$][\w$]*Provider)\b/g)) {
    const local = match[1];
    const info = imports.get(local);
    if (!info || ordered.some((item) => item.local === local)) continue;
    ordered.push({ local, ...info });
  }
  return ordered;
}

/** Liste finale des Providers : ceux de app/_layout en premier (externes), puis les autres détectés dans le projet. */
function buildProviderList(rawFiles, dependencies) {
  const seen = new Set();
  const list = [];
  const add = (item) => {
    const key = `${item.importPath}#${item.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({
      ...item,
      queryClient: item.name === 'QueryClientProvider' && dependencies['@tanstack/react-query'] !== undefined,
    });
  };
  readLayoutProviders(rawFiles, dependencies).forEach(add);
  collectProviderCandidates(rawFiles)
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((candidate) =>
      add({ name: candidate.name, isDefault: candidate.isDefault, importPath: `./${stripExtension(candidate.path)}` }),
    );
  // Tri strict par rang logique ; à rang égal, l'ordre d'origine (app/_layout puis détection) est conservé.
  const ranked = list
    .map((item, order) => ({ ...item, order }))
    .sort((a, b) => providerRank(a.name) - providerRank(b.name) || a.order - b.order);
  return orderByDependencies(ranked, rawFiles);
}

/** Stem (sans extension) du fichier d'un Provider du projet, ou null pour un paquet npm. */
function providerStem(item) {
  return item.importPath.startsWith('./') ? item.importPath.slice(2) : null;
}

/** Stems des fichiers du projet importés par le fichier source d'un Provider. */
function importedStems(stem, rawFiles) {
  const path = Object.keys(rawFiles).find((candidate) => stripExtension(candidate) === stem);
  if (!path || BINARY_ASSET_PATTERN.test(path)) return [];
  const stems = [];
  for (const match of rawFiles[path].matchAll(/from\s+(['"])([^'"]+)\1/g)) {
    const resolved = resolveLayoutImport(path, match[2], rawFiles, {});
    if (resolved && resolved.startsWith('./')) stems.push(resolved.slice(2));
  }
  return stems;
}

/** Si un Provider dépend d'un autre (import de son module), le fournisseur est placé avant lui. */
function orderByDependencies(list, rawFiles) {
  const result = [...list];
  for (let pass = 0; pass < result.length; pass += 1) {
    let moved = false;
    for (let i = 0; i < result.length && !moved; i += 1) {
      const dependencies = providerStem(result[i]) ? importedStems(providerStem(result[i]), rawFiles) : [];
      for (let j = i + 1; j < result.length; j += 1) {
        const stem = providerStem(result[j]);
        if (stem && dependencies.includes(stem)) {
          const [provider] = result.splice(j, 1);
          result.splice(i, 0, provider);
          moved = true;
          break;
        }
      }
    }
    if (!moved) break;
  }
  return result;
}

/** Client React Query déjà instancié et exporté par le projet : réutilisé pour ne pas créer un second QueryClient. */
function findSharedQueryClient(rawFiles) {
  for (const [path, code] of Object.entries(rawFiles)) {
    if (!/\.(jsx?|tsx?)$/.test(path)) continue;
    const match = code.match(/export\s+(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+QueryClient\s*\(/);
    if (match) return { name: match[1], importPath: `./${stripExtension(path)}` };
  }
  return null;
}

// Globales attendues par le code React Native, définies avant tout autre module du projet.
/**
 * AppRegistry (react-native-web) donne à la racine une hauteur pleine page et une disposition flex.
 * Sans AppRegistry, le rendu direct par createRoot laisse les vues flex:1 se réduire à leur contenu
 * (barre d'onglets rognée). Ce style reproduit ce comportement pour les projets Expo.
 */
const EXPO_ROOT_STYLE_CODE = `(function () {
  var style = document.createElement('style');
  style.textContent = 'html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column;overflow:hidden}';
  document.head.appendChild(style);
})();
`;

/*
 * Connexion OAuth : Google refuse de s'afficher dans une iframe. L'aperçu demande donc au studio d'ouvrir
 * une fenêtre, puis reçoit les paramètres de retour (?code ou #access_token) comme le ferait une redirection.
 */
const OAUTH_SHIM = `
(function () {
  var pending = {};
  var counter = 0;
  function isAuthorize(url) {
    return String(url).indexOf('/auth/v1/authorize') > 0;
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.type !== 'preview-studio:auth-result' || !pending[data.id]) return;
    var resolve = pending[data.id];
    delete pending[data.id];
    resolve(data.cancelled ? null : { search: String(data.search || ''), hash: String(data.hash || '') });
  });
  globalThis.__previewOAuth = function (url) {
    if (window.parent === window) return Promise.resolve(null);
    return new Promise(function (resolve) {
      counter += 1;
      pending[counter] = resolve;
      window.parent.postMessage({ type: 'preview-studio:auth', id: counter, url: String(url) }, '*');
    });
  };
  /*
   * Sur le web, une redirection de connexion recharge la page : l'app relit alors sa session au démarrage.
   * Quand la route de rappel a consommé les paramètres, l'app est donc remontée depuis son écran initial.
   */
  function restartOnceConsumed() {
    var attempts = 0;
    var timer = setInterval(function () {
      attempts += 1;
      var consumed = !window.location.hash && !window.location.search;
      if (!consumed && attempts < 40) return;
      clearInterval(timer);
      if (!consumed || !globalThis.__previewRestart) return;
      setTimeout(function () {
        globalThis.__previewRouterReplace(null);
        globalThis.__previewRestart();
      }, 700);
    }, 250);
  }
  globalThis.__previewIsAuthorize = isAuthorize;
  globalThis.__previewNavigate = function (url) {
    if (!isAuthorize(url)) { window.location.assign(url); return; }
    var target = new URL(String(url)).searchParams.get('redirect_to') || '/';
    globalThis.__previewOAuth(url).then(function (result) {
      if (!result) return;
      window.history.replaceState(null, '', window.location.pathname + result.search + result.hash);
      if (globalThis.__previewRouterReplace) {
        var path = '/' + target.replace(/^https?:[/][/][^/]*/, '').replace(/^[a-z][a-z0-9+.-]*:[/]*/i, '').replace(/[?#].*$/, '').replace(/^[/]+/, '');
        globalThis.__previewRouterReplace(path);
        restartOnceConsumed();
      } else {
        window.location.reload();
      }
    });
  };
})();
`;

const GLOBALS_SHIM = `globalThis.__DEV__ = false;
if (typeof window !== 'undefined') window.__DEV__ = false;
globalThis.global = globalThis;
globalThis.__previewContextDefault = function () {
  function tolerant() {
    const target = function () {};
    return new Proxy(target, {
      get: function (_, key) {
        if (key === 't') return function (k) { return k; };
        if (key === 'user' || key === 'profile') return null;
        if (key === 'loading') return false;
        if (key === 'then') return undefined;
        if (key === 'length') return 0;
        if (key === 'toString' || key === 'valueOf') return function () { return ''; };
        if (key === Symbol.toPrimitive) return function () { return ''; };
        if (key === Symbol.iterator) return function () { return [][Symbol.iterator](); };
        if (typeof key === 'symbol') return undefined;
        return tolerant();
      },
      apply: function () { return tolerant(); },
      construct: function () { return tolerant(); },
    });
  }
  return tolerant();
};
`;

const TAILWIND_DIRECTIVE_PATTERN = /@tailwind\s|@apply\s|@import\s+["']tailwindcss/;
const TAILWIND_CONFIG_FILES = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts'];

/**
 * Lit tailwind.config.* uniquement s'il est purement déclaratif (objet littéral, JavaScript valide).
 * Plugins, require() et syntaxe TypeScript sont signalés et ignorés : le CDN ne peut pas les exécuter.
 */
function readTailwindConfig(rawFiles) {
  const path = TAILWIND_CONFIG_FILES.find((candidate) => rawFiles[candidate] !== undefined);
  if (!path) return null;
  const text = rawFiles[path].replace(/^\uFEFF/, '');
  const exported = /(?:module\.exports\s*=|export\s+default)\s*/.exec(text);
  if (!exported) return { path, text: null, reason: 'export introuvable' };
  const body = text.slice(exported.index + exported[0].length).trim().replace(/;\s*$/, '');
  if (/\b(require|import)\b/.test(text)) return { path, text: null, reason: 'plugins ou imports' };
  if (/^\s*(const|let|var|function|class)\s/m.test(text)) return { path, text: null, reason: 'variables locales' };
  try {
    new Function('return (' + body + ');');
  } catch {
    return { path, text: null, reason: 'syntaxe non JavaScript' };
  }
  return { path, text: body, reason: null };
}

const TAILWIND_CDN_WARNING =
  "Tailwind : cdn.tailwindcss.com n'a pas pu être chargé (bloqueur de contenu, réseau restreint ou hors ligne). Les classes utilitaires ne sont pas appliquées dans cet aperçu.";

function buildTailwindModule(css, configText) {
  const lines = ['(function () {'];
  if (css.trim()) {
    lines.push('  var style = document.createElement("style");');
    lines.push('  style.setAttribute("type", "text/tailwindcss");');
    lines.push('  style.textContent = ' + JSON.stringify(css) + ';');
    lines.push('  document.head.appendChild(style);');
  }
  if (configText) {
    lines.push('  window.tailwind = window.tailwind || {};');
    lines.push('  try { window.tailwind.config = (' + configText + '); } catch (error) { console.warn("[tailwind] config ignorée : " + error.message); }');
  }
  // Sonde : le CDN compile les classes de façon asynchrone, l'élément témoin reste donc en place
  // jusqu'à ce que .hidden s'applique ; l'avertissement n'est émis qu'après 10 s sans résultat.
  lines.push('  var probe = document.createElement("div");');
  lines.push('  probe.className = "hidden";');
  lines.push('  probe.setAttribute("aria-hidden", "true");');
  lines.push('  document.body.appendChild(probe);');
  lines.push('  var attempts = 0;');
  lines.push('  var timer = setInterval(function () {');
  lines.push('    attempts += 1;');
  lines.push('    var applied = window.getComputedStyle(probe).display === "none";');
  lines.push('    if (!applied && attempts < 20) return;');
  lines.push('    clearInterval(timer);');
  lines.push('    if (probe.parentNode) probe.parentNode.removeChild(probe);');
  lines.push('    if (!applied) console.warn(' + JSON.stringify(TAILWIND_CDN_WARNING) + ');');
  lines.push('  }, 500);');
  lines.push('})();');
  return lines.join('\n') + '\n';
}

function buildProject(inputFiles, label, baseWarnings = [], envVars = {}, routeOverride = null) {
  // Tests unitaires et configuration ESLint jamais envoyés à l'aperçu, même si l'appelant ne les a pas filtrés.
  const rawFiles = Object.fromEntries(Object.entries(inputFiles).filter(([path]) => !TEST_FILE_PATTERN.test(path)));
  const warnings = [...baseWarnings];

  if (Object.keys(rawFiles).length === 0) {
    throw new ImportError(
      'NO_FILES',
      'Aucun fichier de code exploitable après filtrage (node_modules, binaires et dossiers de build sont ignorés).',
    );
  }

  let pkg = {};
  if (rawFiles['package.json'] !== undefined) {
    try {
      const parsedPkg = JSON.parse(rawFiles['package.json']);
      pkg = parsedPkg && typeof parsedPkg === 'object' && !Array.isArray(parsedPkg) ? parsedPkg : {};
    } catch {
      warnings.push('package.json invalide : configuration par défaut appliquée.');
    }
  } else {
    warnings.push('Aucun package.json détecté : configuration React par défaut.');
  }

  const declared = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
  const detected = { ...declared, ...(pkg.devDependencies || {}) };

  const usesReactNative = Object.entries(rawFiles).some(
    ([path, code]) => /\.(jsx?|tsx?)$/.test(path) && /(['"])react-native\1/.test(code),
  );
  const isExpo = Boolean(detected.expo || detected['react-native'] || usesReactNative);
  const isNext = Boolean(detected.next);
  const isExpoRouter =
    Boolean(detected['expo-router']) || Object.keys(rawFiles).some((path) => /^app\/(.*\/)?_layout\.[jt]sx?$/.test(path));
  // Le shell de navigation d'Expo Router dépend du mock expo-router : il est fourni dès que le projet l'utilise.
  const usedVirtual = VIRTUAL_MODULES.filter(
    (virtualModule) =>
      (isExpoRouter && virtualModule.pattern === 'expo-router') ||
      (isExpo && virtualModule.pattern === 'react-native-safe-area-context') ||
      usesModule(rawFiles, virtualModule.pattern),
  );
  const hasTailwind = Boolean(detected.tailwindcss);
  const hasTs = Object.keys(rawFiles).some((path) => /\.tsx?$/.test(path));

  const kind = isExpo
    ? 'Expo / React Native Web'
    : isNext
      ? 'Next.js (léger)'
      : detected.vite
        ? 'Vite + React'
        : 'React';

  if (isNext) {
    warnings.push('Next.js : rendu client uniquement. Les routes serveur et les modules next/* ne sont pas supportés.');
  }

  const dependencies = {};
  Object.assign(dependencies, collectCdnPackages(rawFiles));
  const skipped = [];
  for (const [name, version] of Object.entries(declared)) {
    if (SKIPPED_DEPENDENCIES.has(name) || SKIPPED_DEPENDENCY_PATTERN.test(name)) {
      // Paquets remplacés par un mock dédié (expo-router, polices Google…) : aucun avertissement ici.
      const mocked = isDedicatedPackage(name, VIRTUAL_MODULES.map((virtualModule) => virtualModule.pattern));
      if (!mocked && !SILENT_SKIPPED_DEPENDENCIES.has(name) && !/^@types\//.test(name)) skipped.push(name);
      continue;
    }
    if (typeof version !== 'string' || UNSUPPORTED_VERSION_PATTERN.test(version)) continue;
    dependencies[name] = version;
  }
  // react-native-web est requis dès que l'app est Expo/RN ou utilise un mock qui s'appuie dessus.
  if (isExpo || usedVirtual.length > 0) dependencies['react-native-web'] = '0.19.13';
  if (usedVirtual.some((virtualModule) => ['lucide-react-native', '@expo/vector-icons'].includes(virtualModule.pattern))) {
    dependencies['lucide-react'] = '0.460.0';
  }

  // Paquets exclus sans mock dédié : mock générique automatique pour éviter tout DependencyNotFoundError.
  const excludedPackages = collectExcludedImports(
    rawFiles,
    VIRTUAL_MODULES.map((module) => module.pattern),
  );
  const genericModules = excludedPackages.map((name) => ({
    pattern: name,
    file: `__mock_${name.replace(/[^A-Za-z0-9]+/g, '_')}.js`,
    build: buildGenericModule,
  }));
  const activeModules = [...usedVirtual, ...genericModules];
  if (genericModules.length > 0) {
    warnings.push(
      `Modules sans mock dédié remplacés par un mock générique (fonctionnalités natives non simulées) : ${excludedPackages.join(', ')}.`,
    );
  }
  if (skipped.length > 0) {
    warnings.push(`Dépendances non compatibles avec le web ignorées : ${skipped.join(', ')}.`);
  }
  if (Object.keys(declared).some((name) => name.startsWith('@expo-google-fonts/'))) {
    warnings.push("Polices Google (@expo-google-fonts) : remplacées par la police système dans l'aperçu.");
  }

  const entryPath =
    (isExpoRouter && routeOverride && rawFiles[routeOverride] !== undefined ? routeOverride : undefined) ??
    ENTRY_CANDIDATES.find((path) => rawFiles[path] !== undefined) ??
    (isExpoRouter ? findRouterEntry(rawFiles) : undefined);
  const mainPath = MAIN_CANDIDATES.find((path) => rawFiles[path] !== undefined);

  if (isExpoRouter && !entryPath) {
    throw new ImportError(
      'EXPO_ROUTER',
      "Expo Router détecté sans point d'entrée web : ajoutez app/index.tsx ou un App.tsx à la racine de l'application.",
    );
  }
  const routerTable = isExpoRouter ? buildRouterTable(rawFiles, entryPath) : null;
  const useRouterShell = Boolean(routerTable && routerTable.routes.length > 0);
  // Sans écran imposé, l'app démarre comme sur un téléphone : son _layout racine est exécuté.
  const hasRootLayout = Boolean(useRouterShell && routerTable.rootLayoutFile);
  const runRootLayout = hasRootLayout && !routeOverride;

  if (!entryPath && !mainPath) {
    throw new ImportError(
      'NO_ENTRY',
      "Point d'entrée introuvable (App.jsx, App.tsx, App.js, src/main.jsx, index.js…).",
    );
  }

  const indexFile = `index.${hasTs ? 'tsx' : 'js'}`;
  const cssPath = CSS_CANDIDATES.find((path) => rawFiles[path] !== undefined);
  const cssImport = cssPath ? `import ${JSON.stringify(`./${cssPath}`)};\n` : '';

  const sandpackFiles = {};
  // Images : chaque fichier devient un module dont la valeur par défaut est la Data URL.
  const assetModuleOf = {};
  const missingAssets = new Set();
  Object.keys(rawFiles)
    .filter((path) => BINARY_ASSET_PATTERN.test(path))
    .sort()
    .forEach((path, index) => {
      assetModuleOf[path] = `__asset_${index}.js`;
      sandpackFiles[`/__asset_${index}.js`] = { code: assetModuleCode(path, rawFiles[path]) };
    });
  sandpackFiles['/__asset_placeholder.js'] = { code: `export default ${JSON.stringify(PLACEHOLDER_GIF)};\n` };
  sandpackFiles['/__asset_placeholder_svg.js'] = { code: SVG_PLACEHOLDER_MODULE };
  for (const [path, code] of Object.entries(rawFiles)) {
    if (path === 'package.json' || BINARY_ASSET_PATTERN.test(path) || TAILWIND_CONFIG_FILES.includes(path)) continue;
    sandpackFiles[`/${path}`] = {
      code: injectEnv(rewriteSource(code, isExpo, path, rawFiles, activeModules, assetModuleOf, missingAssets), envVars),
    };
  }
  if (missingAssets.size > 0) {
    warnings.push(
      `Assets remplacés par un placeholder (absents, trop lourds ou non supportés) : ${[...missingAssets].slice(0, 8).join(', ')}.`,
    );
  }
  for (const virtualModule of activeModules) {
    const names = collectNamedImports(rawFiles, virtualModule.pattern);
    sandpackFiles[`/${virtualModule.file}`] = { code: withMissingExports(virtualModule.build(names), names) };
  }

  // Tailwind : les directives ne sont pas valides en CSS brut. Elles sont déplacées dans un <style type="text/tailwindcss">
  // que le CDN compile ; le tailwind.config déclaratif est repris dans la même passe.
  const tailwindCssPaths = Object.keys(rawFiles).filter(
    (path) => /\.css$/i.test(path) && TAILWIND_DIRECTIVE_PATTERN.test(rawFiles[path]),
  );
  const tailwindConfig = hasTailwind || tailwindCssPaths.length > 0 ? readTailwindConfig(rawFiles) : null;
  if (tailwindConfig && tailwindConfig.reason) {
    warnings.push(`Tailwind : tailwind.config ignoré (${tailwindConfig.reason}). Les thèmes personnalisés ne sont pas appliqués.`);
  }
  const usesTailwind = hasTailwind || tailwindCssPaths.length > 0;
  const tailwindImport = usesTailwind ? "import './__tailwind.js';\n" : '';
  if (usesTailwind) {
    for (const path of tailwindCssPaths) {
      sandpackFiles[`/${path}`] = { code: '/* Directives Tailwind : compilées par le CDN via __tailwind.js. */\n' };
    }
    sandpackFiles['/__tailwind.js'] = {
      code: buildTailwindModule(tailwindCssPaths.map((path) => rawFiles[path]).join('\n'), tailwindConfig ? tailwindConfig.text : null),
    };
  }

  // Globales React Native : importées en premier (les import ESM sont hissés, une instruction inline arriverait trop tard).
  sandpackFiles['/__globals.js'] = { code: GLOBALS_SHIM + OAUTH_SHIM };
  const globalsImport = "import './__globals.js';\n";

  // Variables d'environnement : fichier .env virtuel + shim process.env importé juste après les globales.
  const envKeys = Object.keys(envVars);
  const envImport = envKeys.length > 0 ? "import './__env.js';\n" : '';
  if (envKeys.length > 0) {
    sandpackFiles['/.env'] = {
      code: serializeEnv(envVars),
    };
    sandpackFiles['/__env.js'] = {
      code: `${GLOBALS_SHIM}globalThis.process = globalThis.process ?? {};
globalThis.process.env = { ...(globalThis.process.env ?? {}), ...${JSON.stringify(envVars)} };
`,
    };
  }

  const bootImports = `${globalsImport}${tailwindImport}${envImport}`;
  let entry;
  if (entryPath) {
    entry = `/${indexFile}`;
    const providers = buildProviderList(rawFiles, dependencies);
    const needsQueryClient = providers.some((provider) => provider.queryClient);
    const sharedClient = needsQueryClient ? findSharedQueryClient(rawFiles) : null;
    const providerImports = [
      ...(sharedClient
        ? [`import { ${sharedClient.name} as PreviewSharedQueryClient } from ${JSON.stringify(sharedClient.importPath)};`]
        : needsQueryClient
          ? ["import { QueryClient as PreviewQueryClient } from '@tanstack/react-query';"]
          : []),
      ...providers.map((provider, index) =>
        provider.isDefault
          ? `import PreviewProvider${index} from ${JSON.stringify(provider.importPath)};`
          : `import { ${provider.name} as PreviewProvider${index} } from ${JSON.stringify(provider.importPath)};`,
      ),
    ]
      .filter(Boolean)
      .join('\n');
    const queryClientDecl = sharedClient
      ? 'const PREVIEW_QUERY_CLIENT = PreviewSharedQueryClient;'
      : needsQueryClient
        ? 'const PREVIEW_QUERY_CLIENT = new PreviewQueryClient();'
        : '';
    const providerList = providers
      .map((provider, index) =>
        `{ Component: PreviewProvider${index}, props: ${provider.queryClient ? '{ client: PREVIEW_QUERY_CLIENT }' : 'null'} }`,
      )
      .join(',\n  ');
    const screenSetup = useRouterShell
      ? buildRouterSetup(routerTable, runRootLayout)
      : {
          imports: `import * as AppModule from './${stripExtension(entryPath)}';`,
          body: 'const App = AppModule.default ?? AppModule.App;',
          element: '<App />',
        };
    sandpackFiles[entry] = {
      code: `${bootImports}${cssImport}import React from 'react';
import { createRoot } from 'react-dom/client';
${screenSetup.imports}
${providerImports}

${screenSetup.body}
${queryClientDecl}
const PREVIEW_PROVIDERS = [
  ${providerList}
];

${PREVIEW_ERROR_BOUNDARY}

function withProviders(node) {
  return PREVIEW_PROVIDERS.reduceRight((child, entry) => React.createElement(entry.Component, entry.props, child), node);
}

${isExpo ? EXPO_ROOT_STYLE_CODE : ''}${/* StrictMode rejoue les effets, ce qu'Expo ne fait pas : une redirection de démarrage serait perdue. */ ''}function PreviewRoot() {
  const [run, setRun] = React.useState(0);
  React.useEffect(() => {
    globalThis.__previewRestart = () => setRun((value) => value + 1);
  }, []);
  return (
    <React.Fragment key={run}>
    <PreviewErrorBoundary>
      ${
        screenSetup.runRootLayout
          ? `<PreviewRootShell fallback={withProviders(${screenSetup.element})} />`
          : `{withProviders(${screenSetup.element})}`
      }
    </PreviewErrorBoundary>
    </React.Fragment>
  );
}

createRoot(document.getElementById('root')).render(
  <${isExpo ? 'React.Fragment' : 'React.StrictMode'}>
    <PreviewRoot />
  </${isExpo ? 'React.Fragment' : 'React.StrictMode'}>
);
`,
    };
  } else if (ROOT_INDEX_FILES.includes(mainPath)) {
    entry = `/${mainPath}`;
    sandpackFiles[entry] = { code: `${bootImports}${sandpackFiles[entry].code}` };
  } else {
    entry = `/${indexFile}`;
    sandpackFiles[entry] = {
      code: `${bootImports}${cssImport}import './${stripExtension(mainPath)}';\n`,
    };
  }

  return {
    id: `${Date.now()}`,
    routes: isExpoRouter ? listRoutes(rawFiles) : [],
    activeRoute: runRootLayout ? '' : entryPath,
    hasRootLayout,
    isNative: isExpo,
    name: pkg.name || label,
    label,
    kind,
    template: hasTs ? 'react-ts' : 'react',
    entry,
    sandpackFiles,
    dependencies,
    externalResources: usesTailwind ? ['https://cdn.tailwindcss.com'] : [],
    fileCount: Object.keys(rawFiles).length,
    warnings,
    rawFiles,
    baseWarnings,
  };
}

/* ============================================================================
 * Sous-composants
 * ========================================================================== */

const FRAME_PADDING = 12;
const DEVICE_SIZES = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
};

/** Échelle à appliquer pour que le cadre, rendu à sa taille réelle, tienne dans l'espace disponible. */
function useFitScale(width, height) {
  const ref = useRef(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const update = () => {
      const next = Math.min(1, node.clientWidth / width, node.clientHeight / height);
      if (next > 0) setScale(next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width, height]);
  return [ref, scale];
}

/** Couleur de barre d'état demandée par l'app (expo-status-bar) : clair sur fond sombre, sinon foncé. */
function useStatusBarLight() {
  const [light, setLight] = useState(false);
  useEffect(() => {
    const onMessage = (event) => {
      if (!event.data || event.data.type !== 'preview-studio:status-bar') return;
      if (![...document.querySelectorAll('iframe')].some((frame) => frame.contentWindow === event.source)) return;
      setLight(event.data.style === 'light');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return light;
}

function StatusBarContent() {
  return (
    <>
      <span>9:41</span>
      <span className="flex items-center gap-[5px]" style={{ height: 20 }}>
        <svg width="17" height="11" viewBox="0 0 17 11" fill="currentColor">
          <rect x="0" y="7" width="3" height="4" rx="0.8" />
          <rect x="4.6" y="5" width="3" height="6" rx="0.8" />
          <rect x="9.2" y="2.5" width="3" height="8.5" rx="0.8" />
          <rect x="13.8" y="0" width="3" height="11" rx="0.8" />
        </svg>
        <svg width="16" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M1 3.8a10 10 0 0 1 14 0M3.6 6.5a6.3 6.3 0 0 1 8.8 0" />
          <circle cx="8" cy="9.4" r="0.7" fill="currentColor" />
        </svg>
        <span className="inline-block h-[11px] w-[22px] rounded-[3px] border border-current p-[1.5px]">
          <span className="block h-full w-full rounded-[1px] bg-current" />
        </span>
      </span>
    </>
  );
}

function DeviceFrame({ device, native, children }) {
  const size = DEVICE_SIZES[device] ?? DEVICE_SIZES.mobile;
  const frameWidth = size.width + FRAME_PADDING * 2;
  const frameHeight = size.height + FRAME_PADDING * 2;
  const [fitRef, scale] = useFitScale(frameWidth, frameHeight);
  const lightBar = useStatusBarLight();

  if (device === 'desktop') {
    return (
      <div className="h-full w-full overflow-hidden rounded-lg border border-white/10 bg-white">
        {children}
      </div>
    );
  }

  const isTablet = device === 'tablet';
  return (
    <div ref={fitRef} className="relative h-full w-full overflow-hidden">
    <div
      className={`absolute left-1/2 top-1/2 flex flex-col bg-zinc-950 p-3 shadow-2xl ring-1 ring-white/10 ${
        isTablet ? 'rounded-[28px]' : 'rounded-[52px]'
      }`}
      style={{
        width: frameWidth,
        height: frameHeight,
        transform: `translate(-50%, -50%) scale(${scale})`,
      }}
    >
      {!isTablet && (
        <div aria-hidden="true">
          <div className="absolute -left-[3px] top-[130px] h-8 w-[3px] rounded-l bg-zinc-700" />
          <div className="absolute -left-[3px] top-[190px] h-16 w-[3px] rounded-l bg-zinc-700" />
          <div className="absolute -left-[3px] top-[268px] h-16 w-[3px] rounded-l bg-zinc-700" />
          <div className="absolute -right-[3px] top-[215px] h-24 w-[3px] rounded-r bg-zinc-700" />
        </div>
      )}
      {!isTablet && (
        <div className="pointer-events-none absolute left-1/2 top-5 z-10 h-7 w-28 -translate-x-1/2 rounded-full bg-black" aria-hidden="true" />
      )}
      <div
        className={`relative flex min-h-0 flex-1 flex-col overflow-hidden bg-white ${
          isTablet ? 'rounded-[20px]' : 'rounded-[40px]'
        }`}
      >
        {/* App native : plein écran, barres superposées. Site web : zones réservées comme dans un navigateur. */}
        <div
          className={`flex shrink-0 items-start justify-between px-7 font-semibold ${
            native ? `pointer-events-none absolute inset-x-0 top-0 z-10 ${lightBar ? 'text-white' : 'text-black'}` : 'text-black'
          }`}
          style={{ height: isTablet ? 24 : 47, paddingTop: isTablet ? 2 : 13, fontSize: 15, lineHeight: '20px' }}
          aria-hidden="true"
        >
          <StatusBarContent />
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
        {(native || !isTablet) && (
          <div
            className={`flex shrink-0 items-end justify-center ${
              native ? 'pointer-events-none absolute inset-x-0 bottom-0 z-10' : 'bg-white'
            }`}
            style={{ height: isTablet ? 20 : 34 }}
            aria-hidden="true"
          >
            <div className={`mb-[8px] h-[5px] w-[134px] rounded-full ${native && lightBar ? 'bg-white' : 'bg-black'}`} />
          </div>
        )}
      </div>
    </div>
    </div>
  );
}

function Workspace({ view, device, native, sidebarOpen, consoleOpen, onToggleConsole }) {
  return (
    <div className="flex min-h-0 flex-1">
      {sidebarOpen && (
        <aside className="flex w-60 shrink-0 flex-col border-r border-white/10 bg-zinc-950">
          <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Fichiers
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <SandpackFileExplorer />
          </div>
        </aside>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          {view === 'code' ? (
            <SandpackCodeEditor showTabs showLineNumbers style={{ height: '100%' }} />
          ) : (
            <div className="flex h-full w-full items-center justify-center overflow-auto bg-zinc-900 p-6">
              <DeviceFrame device={device} native={native}>
                <SandpackPreview
                  showOpenInCodeSandbox={false}
                  showRefreshButton={false}
                  showSandpackErrorOverlay
                  style={{ height: '100%', width: '100%' }}
                />
              </DeviceFrame>
            </div>
          )}
        </div>

        <div className="border-t border-white/10 bg-zinc-950">
          <button
            type="button"
            onClick={onToggleConsole}
            aria-expanded={consoleOpen}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-zinc-400 transition hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <Terminal size={14} aria-hidden="true" />
            Console {consoleOpen ? '(masquer)' : '(afficher)'}
          </button>
          {consoleOpen && <SandpackConsole style={{ height: 180 }} />}
        </div>
      </section>
    </div>
  );
}

/** Variables saisies dans des champs dédiés : elles ont priorité sur le texte libre. */
const DEDICATED_FIELDS = [
  {
    key: 'EXPO_PUBLIC_SUPABASE_URL',
    label: 'URL Supabase',
    placeholder: 'https://xxxx.supabase.co',
    autoComplete: 'url',
  },
  {
    key: 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    label: 'Clé anon (publique)',
    placeholder: 'eyJ…',
    autoComplete: 'off',
  },
];
const DEDICATED_KEYS = new Set(DEDICATED_FIELDS.map((field) => field.key));

/**
 * Détecte une clé service_role (droits totaux, contournement de la RLS) : JWT dont le payload
 * contient role=service_role, nouvelle clé sb_secret_, ou mention explicite dans la valeur.
 */
function isServiceRoleSecret(value) {
  if (/^sb_secret_/i.test(value) || /service_role/i.test(value)) return true;
  const payload = value.split('.')[1];
  if (!payload) return false;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    return JSON.parse(json)?.role === 'service_role';
  } catch {
    return false;
  }
}

function EnvModal({ initialText, onClose, onSave }) {
  const [fields, setFields] = useState(() => {
    const initial = parseEnvText(initialText).vars;
    return Object.fromEntries(DEDICATED_FIELDS.map((field) => [field.key, initial[field.key] ?? '']));
  });
  const [text, setText] = useState(() => {
    const initial = parseEnvText(initialText).vars;
    const rest = Object.fromEntries(Object.entries(initial).filter(([key]) => !DEDICATED_KEYS.has(key)));
    return Object.keys(rest).length > 0 ? serializeEnv(rest) : '';
  });
  const parsed = parseEnvText(text);
  const errors = parsed.errors;
  // Un champ dédié non vide prime ; sinon la valeur collée dans la zone de texte est conservée (plus rien d'ignoré en silence).
  const vars = {
    ...parsed.vars,
    ...Object.fromEntries(
      DEDICATED_FIELDS.map((field) => [field.key, fields[field.key].trim()]).filter(([, value]) => value !== ''),
    ),
  };
  const urlValue = (vars.EXPO_PUBLIC_SUPABASE_URL ?? '').trim();
  const urlError =
    urlValue !== '' && !/^https:\/\/[^\s/]+/.test(urlValue)
      ? "L'URL doit commencer par https:// (ex. https://xxxx.supabase.co)."
      : null;
  const count = Object.keys(vars).length;
  const serviceRoleDetected = Object.entries(vars).some(
    ([key, value]) => /SERVICE_ROLE/i.test(key) || isServiceRoleSecret(value),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="env-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div className="flex w-full max-w-xl flex-col gap-4 rounded-2xl border border-white/10 bg-zinc-900 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="env-modal-title" className="text-base font-semibold">Variables d'environnement</h2>
            <p className="mt-1 text-sm text-zinc-400">
              Renseignez les champs Supabase, ou collez d'autres variables une par ligne.
              Elles sont injectées dans l'aperçu et mémorisées dans ce navigateur uniquement.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="grid gap-3">
          {DEDICATED_FIELDS.map((field) => {
            const inputId = `env-field-${field.key}`;
            const invalid = field.key === 'EXPO_PUBLIC_SUPABASE_URL' && urlError !== null;
            return (
              <div key={field.key} className="flex flex-col gap-1.5">
                <label htmlFor={inputId} className="text-xs font-medium text-zinc-300">
                  {field.label}
                  <code className="ml-2 font-normal text-zinc-500">{field.key}</code>
                </label>
                <input
                  id={inputId}
                  type="text"
                  value={fields[field.key]}
                  onChange={(event) => setFields((current) => ({ ...current, [field.key]: event.target.value }))}
                  placeholder={field.placeholder}
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="off"
                  aria-invalid={invalid}
                  aria-describedby={invalid ? `${inputId}-error` : undefined}
                  className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none focus:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-500"
                />
                {invalid && (
                  <p id={`${inputId}-error`} className="text-xs text-amber-300">
                    {urlError}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <label htmlFor="env-extra-text" className="text-xs font-medium text-zinc-300">
          Autres variables <span className="font-normal text-zinc-500">(une par ligne, facultatif)</span>
        </label>
        <textarea
          id="env-extra-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={4}
          spellCheck={false}
          autoComplete="off"
          placeholder={'EXPO_PUBLIC_AUTRE_CLE=valeur'}
          className="w-full resize-y rounded-lg border border-white/10 bg-zinc-950 p-3 font-mono text-xs text-zinc-200 outline-none focus:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-500"
        />

        {serviceRoleDetected && (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-red-500/10 p-3 text-xs text-red-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            Une clé service_role a été détectée. Ne l'utilisez jamais dans une application mobile ou une prévisualisation : seule la clé anon doit être saisie.
          </p>
        )}

        {errors.length > 0 && (
          <ul className="space-y-1 text-xs text-amber-300">
            {errors.map((message) => (
              <li key={message} className="flex items-center gap-1.5">
                <AlertTriangle size={12} aria-hidden="true" />
                {message}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <span className="text-xs text-zinc-500">
            {count} variable{count > 1 ? 's' : ''} valide{count > 1 ? 's' : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setText('');
                setFields(Object.fromEntries(DEDICATED_FIELDS.map((field) => [field.key, ''])));
              }}
              className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
            >
              <Trash2 size={14} aria-hidden="true" />
              Effacer
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 px-3 py-2 text-sm hover:bg-white/10"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => onSave(serializeEnv(vars))}
              disabled={urlError !== null || serviceRoleDetected}
              className="rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Enregistrer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * Application
 * ========================================================================== */

const AUTH_CALLBACK_PAGE = '/connexion-apercu.html';
const AUTH_CHANNEL = 'preview-studio-auth';

/** Adresse de connexion Supabase ouverte par le studio, ou null si la demande n'est pas légitime. */
function buildAuthUrl(rawUrl, envVars) {
  try {
    const url = new URL(rawUrl);
    const declared = Object.values(envVars).some((value) => {
      try {
        return new URL(value).host === url.host;
      } catch {
        return false;
      }
    });
    if (url.protocol !== 'https:' || url.pathname !== '/auth/v1/authorize') return null;
    if (!declared && !url.hostname.endsWith('.supabase.co')) return null;
    url.searchParams.set('redirect_to', window.location.origin + AUTH_CALLBACK_PAGE);
    return url.toString();
  } catch {
    return null;
  }
}

/** Connexion OAuth demandée par l'aperçu : fenêtre dédiée, puis renvoi du résultat à l'iframe d'origine. */
function usePreviewAuth(envVars) {
  const [pending, setPending] = useState(null);
  const pendingRef = useRef(null);

  const finish = useCallback((result) => {
    const request = pendingRef.current;
    if (!request) return;
    pendingRef.current = null;
    setPending(null);
    request.source.postMessage({ type: 'preview-studio:auth-result', id: request.id, ...result }, request.origin);
  }, []);

  const openWindow = useCallback(() => {
    if (pendingRef.current) window.open(pendingRef.current.url, 'preview-studio-connexion', 'width=480,height=720');
  }, []);

  useEffect(() => {
    const onMessage = (event) => {
      const data = event.data;
      if (!data || data.type !== 'preview-studio:auth') return;
      const fromPreview = [...document.querySelectorAll('iframe')].some((frame) => frame.contentWindow === event.source);
      if (!fromPreview) return;
      const url = buildAuthUrl(String(data.url), envVars);
      if (!url) {
        event.source.postMessage({ type: 'preview-studio:auth-result', id: data.id, cancelled: true }, event.origin);
        return;
      }
      finish({ cancelled: true });
      pendingRef.current = { id: data.id, url, source: event.source, origin: event.origin };
      setPending({ url });
      openWindow();
    };
    window.addEventListener('message', onMessage);
    const channel = new BroadcastChannel(AUTH_CHANNEL);
    channel.onmessage = (event) => finish({ search: String(event.data?.search ?? ''), hash: String(event.data?.hash ?? '') });
    return () => {
      window.removeEventListener('message', onMessage);
      channel.close();
    };
  }, [envVars, finish, openWindow]);

  return { pending, openWindow, cancel: () => finish({ cancelled: true }) };
}

function AuthBanner({ auth }) {
  if (!auth.pending) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-violet-400/30 bg-violet-500/15 px-4 py-2 text-xs text-violet-100">
      <span className="min-w-0 flex-1">
        Connexion en cours dans une autre fenêtre. Si elle ne revient pas ici, ajoutez cette adresse dans Supabase
        (Authentication, URL Configuration, Redirect URLs) :{' '}
        <code className="select-all break-all text-white">{window.location.origin + AUTH_CALLBACK_PAGE}</code>
      </span>
      <button type="button" onClick={auth.openWindow} className="rounded-md bg-violet-500 px-3 py-1.5 font-medium text-white hover:bg-violet-400">
        Ouvrir la fenêtre
      </button>
      <button type="button" onClick={auth.cancel} className="rounded-md border border-white/20 px-3 py-1.5 hover:bg-white/10">
        Annuler
      </button>
    </div>
  );
}

function StudioApp() {
  const [project, setProject] = useState(null);
  const [envText, setEnvText] = useState(loadStoredEnv);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envRevision, setEnvRevision] = useState(0);
  const [envNotice, setEnvNotice] = useState(null);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [device, setDevice] = useState('mobile');
  const [view, setView] = useState('preview');
  // Barre latérale ouverte par défaut seulement sur écran large, pour ne pas écraser l'aperçu.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return window.innerWidth >= 1024;
    } catch {
      return true;
    }
  });
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [routeOverride, setRouteOverride] = useState(null);
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef(null);

  const runImport = async (task, fallbackMessage) => {
    setBusy(true);
    setError(null);
    setStatus('');
    try {
      const next = await task((message) => setStatus(message));
      setProject(next);
      setRouteOverride(null);
      setView('preview');
    } catch (err) {
      console.error(err);
      setError(err instanceof ImportError ? err.message : fallbackMessage);
    } finally {
      setBusy(false);
      setStatus('');
    }
  };

  const handleZipFile = (file) => {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setError('Format non supporté : déposez une archive .zip.');
      return;
    }

    runImport(async (onStatus) => {
      if (file.size > MAX_ZIP_BYTES) {
        throw new ImportError(
          'ZIP_TOO_LARGE',
          'Archive trop volumineuse (100 Mo maximum). Retirez node_modules et les dossiers de build avant de la compresser.',
        );
      }
      onStatus("Décompression de l'archive…");
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter((entry) => !entry.dir);

      if (entries.length === 0) throw new ImportError('EMPTY', 'Archive ZIP vide.');

      const root = detectZipRoot(entries.map((entry) => entry.name));
      const byPath = {};
      for (const entry of entries) {
        const path = root && entry.name.startsWith(root) ? entry.name.slice(root.length) : entry.name;
        if (!path || isIgnoredPath(path)) continue;
        byPath[path] = entry;
      }

      const allPaths = Object.keys(byPath);
      const readText = async (path) => new TextDecoder('utf-8').decode(await byPath[path].async('uint8array'));

      // Même logique que pour GitHub : dossier applicatif, puis priorité et limite.
      const appRoot = await resolveAppRoot(allPaths, readText);
      const scoped = scopePaths(allPaths, appRoot);
      const textScoped = scoped.filter((path) => !BINARY_ASSET_PATTERN.test(path));
      const imageKeys = scoped.filter((path) => BINARY_ASSET_PATTERN.test(path));
      const selected = prioritize(textScoped, MAX_FILES);
      const warnings = [];
      if (appRoot) warnings.push(`Sous-dossier applicatif détecté : ${appRoot}`);
      if (selected.length < textScoped.length) warnings.push(`Projet tronqué à ${MAX_FILES} fichiers.`);

      const files = {};
      let skippedLarge = 0;
      let textBudget = MAX_TEXT_BYTES;
      let budgetReached = false;
      for (const relPath of selected) {
        const bytes = await byPath[`${appRoot}${relPath}`].async('uint8array');
        if (bytes.byteLength > MAX_FILE_BYTES) {
          skippedLarge += 1;
          continue;
        }
        if (bytes.byteLength > textBudget) {
          budgetReached = true;
          continue;
        }
        textBudget -= bytes.byteLength;
        files[relPath] = new TextDecoder('utf-8').decode(bytes);
      }
      if (skippedLarge > 0) warnings.push(`${skippedLarge} fichier(s) ignoré(s) : taille supérieure à 2 Mo.`);
      if (budgetReached) warnings.push('Budget mémoire du projet atteint : certains fichiers ont été omis.');
      let zipAssetBudget = TOTAL_ASSET_BYTES;
      let zipAssetCount = 0;
      for (const relPath of imageKeys) {
        if (zipAssetCount >= MAX_ASSETS) break;
        const bytes = await byPath[`${appRoot}${relPath}`].async('uint8array');
        if (bytes.byteLength > maxBinaryBytes(relPath) || bytes.byteLength > zipAssetBudget) continue;
        zipAssetBudget -= bytes.byteLength;
        zipAssetCount += 1;
        files[relPath] = `data:${imageMime(relPath)};base64,${bytesToBase64(bytes)}`;
      }

      return buildProject(files, file.name.replace(/\.zip$/i, ''), warnings);
    }, "Impossible de lire cette archive ZIP. Vérifiez qu'il s'agit d'un fichier ZIP valide.");
  };

  const handleGithub = () => {
    if (!repoUrl.trim()) return;
    runImport(async (onStatus) => {
      const result = await importFromGithub(repoUrl, onStatus);
      const warnings = [];
      if (result.appRoot) warnings.push(`Sous-dossier applicatif détecté : ${result.appRoot}`);
      if (result.truncated) warnings.push('Arborescence tronquée par GitHub : certains fichiers peuvent manquer.');
      if (result.dropped > 0) warnings.push(`Projet tronqué à ${MAX_FILES} fichiers : ${result.dropped} ignoré(s).`);
      if (result.failed > 0) {
        warnings.push(`${result.failed} fichier(s) non téléchargé(s) : l'aperçu peut être incomplet.`);
      }
      return buildProject(result.files, result.label, warnings);
    }, 'Import GitHub impossible. Réessayez plus tard ou utilisez un fichier ZIP.');
  };

  const onDragOver = (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    setDragging(true);
  };

  const onDragLeave = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
  };

  const onDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    handleZipFile(event.dataTransfer?.files?.[0]);
  };

  const openFilePicker = () => fileInputRef.current?.click();

  // Une clé service_role présente dans le stockage (sauvegardée avant le blocage) n'est jamais injectée.
  const parsedEnv = useMemo(() => parseEnvText(envText).vars, [envText]);
  const blockedServiceKeys = useMemo(
    () => Object.keys(parsedEnv).filter((key) => /SERVICE_ROLE/i.test(key) || isServiceRoleSecret(parsedEnv[key])),
    [parsedEnv],
  );
  const envVars = useMemo(
    () => Object.fromEntries(Object.entries(parsedEnv).filter(([key]) => !blockedServiceKeys.includes(key))),
    [parsedEnv, blockedServiceKeys],
  );
  const previewAuth = usePreviewAuth(envVars);
  const envCount = Object.keys(envVars).length;

  // Recompile le projet brut à chaque changement de variables : une erreur inattendue reste contenue, sans écran blanc.
  const compileResult = useMemo(() => {
    if (!project) return { compiled: null, error: null };
    try {
      return {
        compiled: buildProject(project.rawFiles, project.label, project.baseWarnings, envVars, routeOverride),
        error: null,
      };
    } catch (err) {
      console.error(err);
      return {
        compiled: null,
        error: err instanceof ImportError ? err.message : "Erreur inattendue lors de la préparation de l'aperçu.",
      };
    }
  }, [project, envVars, routeOverride]);
  const compiled = compileResult.compiled;
  // Objets stables : une nouvelle référence ferait recompiler Sandpack et redémarrer l'app à chaque clic dans le studio.
  const sandpackSetup = useMemo(
    () => (compiled ? { dependencies: compiled.dependencies, entry: compiled.entry } : undefined),
    [compiled],
  );
  const sandpackOptions = useMemo(
    () => ({ externalResources: compiled?.externalResources ?? [], recompileMode: 'delayed', recompileDelay: 500 }),
    [compiled],
  );
  const compileError = compileResult.error;

  const handleSaveEnv = (text) => {
    setEnvText(text);
    const saved = saveStoredEnv(text);
    setEnvNotice(
      saved ? null : 'Variables appliquées pour cette session uniquement : le stockage du navigateur est indisponible.',
    );
    setEnvRevision((revision) => revision + 1);
    setEnvModalOpen(false);
  };

  const dropZone = (
    <div className="flex flex-1 items-center justify-center p-6">
      <div
        className={`flex max-w-lg flex-col items-center gap-4 rounded-3xl border-2 border-dashed p-10 text-center transition ${
          dragging ? 'border-violet-400 bg-violet-500/10' : 'border-white/15 bg-zinc-900/60'
        }`}
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-800">
          <FileArchive size={28} aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold">Déposez l'archive ZIP de votre projet</h2>
        <p className="text-sm text-zinc-400">
          Sur GitHub : <em>Code → Download ZIP</em>. Ou collez l'URL d'un dépôt public ci-dessus.
          Aucune commande locale n'est nécessaire.
        </p>
        <button
          type="button"
          onClick={openFilePicker}
          disabled={busy}
          className="rounded-xl bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-500 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          Choisir un fichier .zip
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="flex h-screen flex-col bg-zinc-950 font-sans text-zinc-100"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-zinc-900/80 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-2 pr-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-500">
            <Rocket size={16} aria-hidden="true" />
          </div>
          <span className="text-sm font-semibold">Preview Studio</span>
        </div>

        <form
          className="flex min-w-[260px] flex-1 items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            handleGithub();
          }}
        >
          <div className="relative flex-1">
            <Github
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
              aria-hidden="true"
            />
            <input
              type="url"
              value={repoUrl}
              onChange={(event) => setRepoUrl(event.target.value)}
              placeholder="https://github.com/utilisateur/depot"
              aria-label="URL du dépôt GitHub public"
              disabled={busy}
              className="w-full rounded-lg border border-white/10 bg-zinc-900 py-2 pl-9 pr-3 text-sm outline-none transition focus:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !repoUrl.trim()}
            className="flex items-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
            Charger
          </button>
        </form>

        <button
          type="button"
          onClick={openFilePicker}
          disabled={busy}
          className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800 px-3 py-2 text-sm transition hover:bg-zinc-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <Upload size={16} aria-hidden="true" />
          Importer un ZIP
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(event) => {
            handleZipFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />

        <button
          type="button"
          onClick={() => setEnvModalOpen(true)}
          className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800 px-3 py-2 text-sm transition hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <KeyRound size={16} aria-hidden="true" />
          Variables .env
          {envCount > 0 && (
            <span className="rounded-full bg-violet-600 px-1.5 text-[11px] font-semibold text-white">{envCount}</span>
          )}
        </button>

        {compiled && (
          <button
            type="button"
            onClick={() => setPreviewRevision((revision) => revision + 1)}
            className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800 px-3 py-2 text-sm transition hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <RotateCw size={16} aria-hidden="true" />
            Relancer l'aperçu
          </button>
        )}

        {compiled && compiled.routes.length > 0 && (
          <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-sm text-zinc-300">
            <span className="text-xs font-medium text-zinc-500">Écran</span>
            <select
              value={compiled.activeRoute ?? ''}
              onChange={(event) => setRouteOverride(event.target.value || null)}
              className="max-w-[220px] bg-transparent text-sm text-zinc-100 focus-visible:outline-none"
            >
              {compiled.hasRootLayout && (
                <option value="" className="bg-zinc-900">
                  Démarrage réel
                </option>
              )}
              {compiled.routes.map((route) => (
                <option key={route.path} value={route.path} className="bg-zinc-900">
                  {route.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <div role="radiogroup" aria-label="Taille d'écran" className="flex items-center gap-1 rounded-lg border border-white/10 bg-zinc-900 p-1">
          {Object.entries(DEVICES).map(([key, config]) => {
            const Icon = config.icon;
            const active = device === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={config.label}
                title={config.label}
                onClick={() => setDevice(key)}
                className={`rounded-md p-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                  active ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon size={16} aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-zinc-900 p-1">
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-pressed={sidebarOpen}
            aria-label="Afficher ou masquer l'explorateur"
            title="Explorateur de fichiers"
            disabled={!project}
            className="rounded-md p-1.5 text-zinc-400 transition hover:text-zinc-200 disabled:opacity-30"
          >
            <PanelLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setView('preview')}
            aria-pressed={view === 'preview'}
            aria-label="Aperçu"
            title="Aperçu"
            disabled={!project}
            className={`rounded-md p-1.5 transition disabled:opacity-30 ${view === 'preview' ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
          >
            <Eye size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setView('code')}
            aria-pressed={view === 'code'}
            aria-label="Éditeur de code"
            title="Éditeur de code"
            disabled={!project}
            className={`rounded-md p-1.5 transition disabled:opacity-30 ${view === 'code' ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
          >
            <Code2 size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {busy && (
        <div role="status" className="flex items-center gap-2 border-b border-white/10 bg-violet-500/10 px-4 py-2 text-sm text-violet-200">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {status || 'Traitement en cours…'}
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-200">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Fermer le message"
            className="rounded p-0.5 hover:bg-red-500/20"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {compiled && !busy && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/10 bg-zinc-900/50 px-4 py-2 text-xs text-zinc-400">
          <span className="flex items-center gap-1.5 font-medium text-emerald-300">
            <CheckCircle2 size={14} aria-hidden="true" />
            {compiled.name}
          </span>
          <span>{compiled.kind}</span>
          <span>{compiled.fileCount} fichiers</span>
          {envCount > 0 && <span className="text-violet-300">{envCount} variable{envCount > 1 ? 's' : ''} injectée{envCount > 1 ? 's' : ''}</span>}
          {compiled.warnings.map((warning) => (
            <span key={warning} className="flex items-center gap-1 text-amber-300">
              <AlertTriangle size={12} aria-hidden="true" />
              {warning}
            </span>
          ))}
        </div>
      )}

      {(envNotice || blockedServiceKeys.length > 0) && (
        <div role="alert" className="flex flex-col gap-1 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          {blockedServiceKeys.length > 0 && (
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              Clé service_role ignorée ({blockedServiceKeys.join(', ')}) : elle n'est jamais injectée dans l'aperçu. Retirez-la dans Variables .env.
            </span>
          )}
          {envNotice && (
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              {envNotice}
            </span>
          )}
        </div>
      )}

      <AuthBanner auth={previewAuth} />
      <main className="relative flex min-h-0 flex-1 flex-col">
        {compiled ? (
          <SandpackProvider
            key={`${project.id}-${envRevision}-${routeOverride ?? ''}-${previewRevision}`}
            theme="dark"
            template={compiled.template}
            files={compiled.sandpackFiles}
            customSetup={sandpackSetup}
            options={sandpackOptions}
          >
            <Workspace
              native={compiled.isNative}
              view={view}
              device={device}
              sidebarOpen={sidebarOpen}
              consoleOpen={consoleOpen}
              onToggleConsole={() => setConsoleOpen((open) => !open)}
            />
          </SandpackProvider>
        ) : compileError ? (
          <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle size={24} className="text-amber-300" aria-hidden="true" />
            <p className="max-w-md text-sm text-zinc-300">{compileError}</p>
            <button
              type="button"
              onClick={() => setProject(null)}
              className="rounded-lg border border-white/10 px-3 py-2 text-sm hover:bg-white/10"
            >
              Importer un autre projet
            </button>
          </div>
        ) : (
          dropZone
        )}

        {envModalOpen && (
          <EnvModal
            initialText={envText}
            onClose={() => setEnvModalOpen(false)}
            onSave={handleSaveEnv}
          />
        )}

        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-zinc-950/70 text-lg font-semibold text-violet-200">
            Relâchez l'archive ZIP pour lancer l'aperçu
          </div>
        )}
      </main>
    </div>
  );
}

/**
 * Filet de sécurité au niveau de l'application : une erreur de rendu inattendue affiche un message
 * et un bouton de rechargement, au lieu d'un écran blanc.
 */
class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 p-6 text-center text-zinc-200">
        <AlertTriangle size={28} className="text-amber-300" aria-hidden="true" />
        <h1 className="text-lg font-semibold">Une erreur inattendue est survenue</h1>
        <p className="max-w-md text-sm text-zinc-400">
          Rechargez la page pour repartir d'un état propre. Vos variables mémorisées dans ce navigateur sont conservées.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500"
        >
          Recharger
        </button>
      </div>
    );
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <StudioApp />
    </AppErrorBoundary>
  );
}
