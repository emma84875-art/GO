// Builds the GO web app with no dependencies, and refuses to finish if the output breaks a security rule.
//
// Why no framework: package installs are blocked in this environment (the npm registry cannot be
// reached), so a framework cannot be installed. This build copies static files and checks them.
//
// Checks (any failure exits with status 1 and writes nothing to dist):
//   1. Every HTML page has a Content-Security-Policy with default-src 'none' and no unsafe script rules.
//   2. No inline script, no inline event handler attributes.
//   3. No secret or service role key material in any file (service_role, sb_secret_, JWT-shaped strings).
//   4. No raw HTML sinks in JavaScript (innerHTML, insertAdjacentHTML, document.write, eval).
//   5. Every JavaScript file parses.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');
export const SOURCE = join(ROOT, 'apps', 'web', 'src');
export const OUTPUT = join(ROOT, 'apps', 'web', 'dist');

const SECRET_PATTERNS = [/service_role/i, /sb_secret_/, /SUPABASE_SERVICE/i, /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/];
const RAW_HTML_SINKS = [/\.innerHTML\s*=/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function\s*\(/];
// Supplier adapters and their provider endpoints must never reach the browser: they are fixtures or need secrets.
const SUPPLIER_CODE_IN_BROWSER = [/MockFlightSupplier/, /DuffelFlightSupplier/, /api\.duffel\.com/, /DUFFEL_ACCESS_TOKEN/];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

export function checkWebFiles(sourceDir) {
  const problems = [];
  if (!existsSync(sourceDir)) return [`missing source folder: ${sourceDir}`];
  const files = walk(sourceDir);
  const pages = files.filter((f) => f.endsWith('.html'));
  if (pages.length === 0) problems.push('no HTML pages found');

  for (const file of files) {
    const name = relative(sourceDir, file);
    const text = readFileSync(file, 'utf8');

    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(text)) problems.push(`${name}: matches a secret pattern (${pattern})`);
    }

    if (file.endsWith('.html')) {
      const csp = text.match(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]+content="([^"]+)"/i);
      if (!csp) {
        problems.push(`${name}: no Content-Security-Policy`);
      } else {
        const policy = csp[1];
        if (!/default-src 'none'/.test(policy)) problems.push(`${name}: CSP must start from default-src 'none'`);
        if (/'unsafe-(inline|eval)'/.test(policy)) problems.push(`${name}: CSP allows unsafe inline or eval`);
        if (!/object-src 'none'/.test(policy)) problems.push(`${name}: CSP must set object-src 'none'`);
      }
      for (const tag of text.matchAll(/<script\b[^>]*>/gi)) {
        if (!/\ssrc\s*=/.test(tag[0])) problems.push(`${name}: inline script is not allowed`);
      }
      if (/\son[a-z]+\s*=\s*["']/i.test(text)) problems.push(`${name}: inline event handler attributes are not allowed`);
    }

    if (file.endsWith('.js')) {
      for (const sink of RAW_HTML_SINKS) {
        if (sink.test(text)) problems.push(`${name}: raw HTML or code sink (${sink})`);
      }
      for (const pattern of SUPPLIER_CODE_IN_BROWSER) {
        if (pattern.test(text)) problems.push(`${name}: supplier adapter code must not reach the browser (${pattern})`);
      }
      try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      } catch (error) {
        problems.push(`${name}: does not parse (${String(error.stderr ?? error.message).split('\n')[0]})`);
      }
    }
  }
  return problems;
}

// The search service's origin and the API's origin are added to connect-src only in the built output. The source
// file keeps placeholders, so the source is never tied to a deployed address.
export const SEARCH_PLACEHOLDER = '__FLIGHT_SEARCH_ORIGIN__';
export const API_PLACEHOLDER = '__API_ORIGIN__';

// Returns the origin to allow, or an error. A production build accepts https only and no credentials. A development
// build also accepts http on localhost, so the API and search service can run on this machine.
export function originFor(value, name, { development = false } = {}) {
  if (value === null || value === undefined) return { origin: '' };
  let url;
  try {
    url = new URL(value);
  } catch {
    return { error: `${name} is not a valid URL` };
  }
  const local = development && url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if (url.protocol !== 'https:' && !local) {
    return { error: development ? `${name} must use https (http is allowed only on localhost in a development build)` : `${name} must use https in a production build` };
  }
  if (url.username || url.password) return { error: `${name} must not contain credentials` };
  return { origin: url.origin };
}

export function searchOriginFor(endpoint, options = {}) {
  return originFor(endpoint, 'FLIGHT_SEARCH_ENDPOINT', options);
}

// connect-src may hold 'self', the Supabase wildcard, the two placeholders, and one https origin with no path.
// In a development build, one http origin on localhost is also allowed. Anything else (a wildcard, http, a second
// host) is refused.
export function connectSrcProblems(html, { development = false } = {}) {
  const match = html.match(/connect-src ([^;"]+);/);
  if (!match) return ['the Content-Security-Policy has no connect-src'];
  const problems = [];
  for (const source of match[1].trim().split(/\s+/)) {
    if (source === "'self'" || source === 'https://*.supabase.co' || source === SEARCH_PLACEHOLDER || source === API_PLACEHOLDER) continue;
    if (/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(source)) continue;
    if (development && /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(source)) continue;
    problems.push(`connect-src contains a source that is not allowed: ${source}`);
  }
  return problems;
}

// GO_WEB_BUILD: 'production' (default) or 'development'. A development build turns the development journey on and
// reads its API and search addresses from GO_API_BASE_URL and GO_FLIGHT_SEARCH_ENDPOINT. It is never a deployable build.
export function buildModeFrom(env) {
  const value = env.GO_WEB_BUILD ?? 'production';
  if (value === 'production' || value === 'development') return { mode: value };
  return { error: 'GO_WEB_BUILD must be production or development' };
}

// Settings for the output. A production build refuses the development journey. A development build replaces the
// journey flag and the addresses; the source config.js is not changed.
export function settingsFor(source, mode, env) {
  // A blank variable counts as unset. The production build takes the deployed API and search addresses from the
  // environment (GO_API_BASE_URL, GO_FLIGHT_SEARCH_ENDPOINT); the HTTPS and origin rules below still apply to them.
  const fromEnv = (name, fallback) => {
    const value = (env[name] ?? '').trim();
    return value === '' ? fallback : value;
  };
  if (mode === 'production') {
    if (source.DEVELOPMENT_JOURNEY !== false) return { error: 'DEVELOPMENT_JOURNEY must be false in a production build' };
    return {
      settings: {
        ...source,
        API_BASE_URL: fromEnv('GO_API_BASE_URL', source.API_BASE_URL ?? null),
        FLIGHT_SEARCH_ENDPOINT: fromEnv('GO_FLIGHT_SEARCH_ENDPOINT', source.FLIGHT_SEARCH_ENDPOINT ?? null),
      },
    };
  }
  return {
    settings: {
      ...source,
      DEVELOPMENT_JOURNEY: true,
      API_BASE_URL: fromEnv('GO_API_BASE_URL', null),
      FLIGHT_SEARCH_ENDPOINT: fromEnv('GO_FLIGHT_SEARCH_ENDPOINT', source.FLIGHT_SEARCH_ENDPOINT ?? null),
    },
  };
}

// Sample inventory for one build. GO_SAMPLE_INVENTORY: unset keeps the value in config.js; 1, true or on enables it;
// 0, false or off disables it. Any other value fails the build, so a typo can never ship a silent default.
// Sample mode is never a live service: the API address is not read here, so no build can point at a live API.
const SAMPLE_ON = ['1', 'true', 'on'];
const SAMPLE_OFF = ['0', 'false', 'off'];
export function sampleInventoryFor(env, configValue) {
  const raw = String(env.GO_SAMPLE_INVENTORY ?? '').trim().toLowerCase();
  if (raw === '') return { value: configValue === true };
  if (SAMPLE_ON.includes(raw)) return { value: true };
  if (SAMPLE_OFF.includes(raw)) return { value: false };
  return { error: 'GO_SAMPLE_INVENTORY must be 1, true, on, 0, false or off' };
}

// Staging preview for one build. GO_STAGING_PREVIEW: unset keeps the value in config.js (false); 1, true or on builds a
// separate demonstration site (banner, noindex, robots.txt, X-Robots-Tag). A preview always requires sample inventory,
// so it can never show empty or live-looking pages.
const PREVIEW_ON = ['1', 'true', 'on'];
const PREVIEW_OFF = ['0', 'false', 'off'];
export function previewFor(env, configValue) {
  const raw = String(env.GO_STAGING_PREVIEW ?? '').trim().toLowerCase();
  if (raw === '') return { value: configValue === true };
  if (PREVIEW_ON.includes(raw)) return { value: true };
  if (PREVIEW_OFF.includes(raw)) return { value: false };
  return { error: 'GO_STAGING_PREVIEW must be 1, true, on, 0, false or off' };
}

export const PREVIEW_TITLE = 'GO staging preview (simulated inventory)';
export const PREVIEW_ROBOTS = 'User-agent: *\nDisallow: /\n';
export const PREVIEW_HEADERS = '/*\n  X-Robots-Tag: noindex, nofollow, noarchive\n';

// Turns the production index.html into the preview's. Every marker must match exactly once, or the build fails.
// Production canonical and social-preview metadata must never reach a preview.
export function previewHtml(html) {
  const replacements = [
    ['<title>GO</title>', `<title>${PREVIEW_TITLE}</title>
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="googlebot" content="noindex, nofollow">
  <meta name="description" content="Staging preview of the GO website. Simulated inventory. Not the official booking website.">`],
  ];
  let out = html;
  for (const [from, to] of replacements) {
    if (out.split(from).length !== 2) throw new Error(`preview marker must appear exactly once: ${from}`);
    out = out.replace(from, () => to);
  }
  if (/rel="canonical"|property="og:|name="twitter:/.test(out)) {
    throw new Error('production canonical or social metadata must not appear in a preview');
  }
  return out;
}

// The generated config.js. It holds the source settings with this build's sample and preview choices written in.
export function configSourceFor(settings, sampleInventory, preview = false) {
  const header = '// Generated by scripts/build-web.mjs. Do not edit: change GO_SAMPLE_INVENTORY or GO_STAGING_PREVIEW and rebuild.';
  return `${header}\n// SAMPLE_INVENTORY: ${sampleInventory ? 'on: labelled simulated data, never live' : 'off: sample data is not shown'}.\n// STAGING_PREVIEW: ${preview ? 'on: staging demonstration, simulated data only' : 'off'}.\nexport default ${JSON.stringify({ ...settings, SAMPLE_INVENTORY: sampleInventory, STAGING_PREVIEW: preview }, null, 2)};\n`;
}

async function loadSourceConfig() {
  const configUrl = pathToFileURL(join(SOURCE, 'config.js')).href;
  const { default: config } = await import(configUrl);
  return config;
}

export async function build(env = process.env, output = OUTPUT) {
  const problems = checkWebFiles(SOURCE);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`build-web: ${problem}`);
    console.error(`build-web: ${problems.length} problem(s). Nothing written to dist.`);
    return 1;
  }
  const modeResult = buildModeFrom(env);
  if (modeResult.error) {
    console.error(`build-web: ${modeResult.error}. Nothing written to dist.`);
    return 1;
  }
  const mode = modeResult.mode;
  const development = mode === 'development';
  const { settings, error: settingsError } = settingsFor(await loadSourceConfig(), mode, env);
  if (settingsError) {
    console.error(`build-web: ${settingsError}. Nothing written to dist.`);
    return 1;
  }
  const sample = sampleInventoryFor(env, settings.SAMPLE_INVENTORY === true);
  if (sample.error) {
    console.error(`build-web: ${sample.error}. Nothing written to dist.`);
    return 1;
  }
  const preview = previewFor(env, settings.STAGING_PREVIEW === true);
  if (preview.error) {
    console.error(`build-web: ${preview.error}. Nothing written to dist.`);
    return 1;
  }
  if (preview.value && !sample.value) {
    console.error('build-web: GO_STAGING_PREVIEW requires GO_SAMPLE_INVENTORY=1 (a preview shows only simulated data). Nothing written to dist.');
    return 1;
  }
  if (preview.value && development) {
    console.error('build-web: a staging preview cannot be combined with the development build. Nothing written to dist.');
    return 1;
  }
  if (preview.value && settings.API_BASE_URL) {
    console.error('build-web: a staging preview must not connect to a live API (GO_API_BASE_URL). Nothing written to dist.');
    return 1;
  }
  settings.SAMPLE_INVENTORY = sample.value;
  settings.STAGING_PREVIEW = preview.value;
  const search = originFor(settings.FLIGHT_SEARCH_ENDPOINT, 'FLIGHT_SEARCH_ENDPOINT', { development });
  const api = originFor(settings.API_BASE_URL, 'API_BASE_URL', { development });
  const addressError = search.error ?? api.error;
  if (addressError) {
    console.error(`build-web: ${addressError}. Nothing written to dist.`);
    return 1;
  }
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  cpSync(SOURCE, output, { recursive: true });
  if (development) {
    writeFileSync(join(output, 'config.js'), `// DEVELOPMENT BUILD generated by scripts/build-web.mjs. Not for production.\nexport default ${JSON.stringify(settings, null, 2)};\n`);
  } else {
    writeFileSync(join(output, 'config.js'), configSourceFor(settings, sample.value, preview.value));
  }

  const indexPath = join(output, 'index.html');
  const html = readFileSync(indexPath, 'utf8')
    .replaceAll(SEARCH_PLACEHOLDER, search.origin)
    .replaceAll(API_PLACEHOLDER, api.origin);
  const cspProblems = [
    ...connectSrcProblems(html, { development }),
    ...([SEARCH_PLACEHOLDER, API_PLACEHOLDER].some((p) => html.includes(p)) ? ['placeholder left in the output'] : []),
  ];
  if (cspProblems.length > 0) {
    for (const problem of cspProblems) console.error(`build-web: ${problem}`);
    rmSync(output, { recursive: true, force: true });
    console.error('build-web: Content-Security-Policy check failed. Output removed.');
    return 1;
  }
  if (preview.value) {
    let previewPage;
    try {
      previewPage = previewHtml(html);
    } catch (error) {
      rmSync(output, { recursive: true, force: true });
      console.error(`build-web: ${error.message}. Output removed.`);
      return 1;
    }
    writeFileSync(indexPath, previewPage);
    writeFileSync(join(output, 'robots.txt'), PREVIEW_ROBOTS);
    writeFileSync(join(output, '_headers'), PREVIEW_HEADERS);
  } else {
    writeFileSync(indexPath, html);
  }

  const copied = walk(output).length;
  const searchNote = search.origin ? `search service origin ${search.origin} allowed` : 'no search service origin (flight search not connected)';
  const apiNote = api.origin ? `API origin ${api.origin} allowed` : 'no API origin (booking not connected)';
  const label = development ? 'DEVELOPMENT build (development journey on, not for production)' : 'production build';
  const sampleNote = sample.value ? 'sample inventory ON (labelled simulated data)' : 'sample inventory OFF (no simulated data shown)';
  const previewNote = preview.value ? 'STAGING PREVIEW (noindex, robots.txt, X-Robots-Tag)' : 'no preview markers';
  console.log(`build-web: ${label}: ${copied} files written to ${relative(ROOT, output)} with no problems; ${searchNote}; ${apiNote}; ${sampleNote}; ${previewNote}.`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await build();
}
