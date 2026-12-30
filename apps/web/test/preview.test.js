// Staging preview: a separate, clearly simulated demonstration build. These tests check the build switch, the preview
// HTML (noindex, title, no production canonical or social metadata), the preview files, the generated config, and that
// no secret-like value reaches the generated frontend. Production output must not change.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  build,
  configSourceFor,
  previewFor,
  previewHtml,
  PREVIEW_HEADERS,
  PREVIEW_ROBOTS,
  PREVIEW_TITLE,
} from '../../../scripts/build-web.mjs';

const SOURCE_HTML = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

function filesUnder(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out;
}

describe('GO_STAGING_PREVIEW setting', () => {
  it('keeps the source value when unset', () => {
    assert.deepEqual(previewFor({}, false), { value: false });
    assert.deepEqual(previewFor({}, true), { value: true });
  });

  it('turns the preview on and off with the documented values only', () => {
    for (const on of ['1', 'true', 'on', ' ON ']) assert.deepEqual(previewFor({ GO_STAGING_PREVIEW: on }, false), { value: true });
    for (const off of ['0', 'false', 'off']) assert.deepEqual(previewFor({ GO_STAGING_PREVIEW: off }, true), { value: false });
  });

  it('refuses any other value, so a typo cannot ship a preview or a production build by accident', () => {
    assert.match(previewFor({ GO_STAGING_PREVIEW: 'yes' }, false).error, /GO_STAGING_PREVIEW must be/);
  });
});

describe('preview HTML', () => {
  const page = previewHtml(SOURCE_HTML);

  it('adds noindex, nofollow and noarchive to robots and googlebot', () => {
    assert.match(page, /<meta name="robots" content="noindex, nofollow, noarchive">/);
    assert.match(page, /<meta name="googlebot" content="noindex, nofollow">/);
  });

  it('names the page as a simulated staging preview', () => {
    assert.ok(page.includes(`<title>${PREVIEW_TITLE}</title>`));
    assert.match(page, /Simulated inventory\. Not the official booking website\./);
  });

  it('has no canonical link and no social-preview metadata', () => {
    assert.doesNotMatch(page, /rel="canonical"/);
    assert.doesNotMatch(page, /property="og:/);
    assert.doesNotMatch(page, /name="twitter:/);
  });

  it('keeps the Content-Security-Policy unchanged', () => {
    const csp = (html) => html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    assert.equal(csp(page), csp(SOURCE_HTML));
  });

  it('refuses a page whose markers are missing, rather than shipping an unmarked preview', () => {
    assert.throws(() => previewHtml('<html><head></head></html>'), /must appear exactly once/);
  });

  it('refuses a page that already carries production canonical metadata', () => {
    assert.throws(
      () => previewHtml(SOURCE_HTML.replace('</head>', '<link rel="canonical" href="https://example.invalid/">\n</head>')),
      /canonical or social metadata must not appear/,
    );
  });
});

describe('preview files and config', () => {
  it('robots.txt disallows every path', () => {
    assert.equal(PREVIEW_ROBOTS, 'User-agent: *\nDisallow: /\n');
  });

  it('sends X-Robots-Tag noindex for every path', () => {
    assert.match(PREVIEW_HEADERS, /^\/\*\n {2}X-Robots-Tag: noindex, nofollow, noarchive\n$/);
  });

  it('writes STAGING_PREVIEW into the generated config, off by default', () => {
    assert.match(configSourceFor({ API_BASE_URL: null }, true), /STAGING_PREVIEW": false/);
    assert.match(configSourceFor({ API_BASE_URL: null }, true, true), /STAGING_PREVIEW": true/);
    assert.match(configSourceFor({ API_BASE_URL: null }, true, true), /STAGING_PREVIEW: on: staging demonstration/);
  });
});

describe('builds', () => {
  it('a preview build writes the preview page, robots.txt, X-Robots-Tag and a preview config', async () => {
    const out = mkdtempSync(join(tmpdir(), 'go-preview-'));
    const code = await build({ GO_STAGING_PREVIEW: '1', GO_SAMPLE_INVENTORY: '1' }, out);
    assert.equal(code, 0);
    const index = readFileSync(join(out, 'index.html'), 'utf8');
    assert.match(index, /<meta name="robots" content="noindex, nofollow, noarchive">/);
    assert.equal(readFileSync(join(out, 'robots.txt'), 'utf8'), PREVIEW_ROBOTS);
    assert.equal(readFileSync(join(out, '_headers'), 'utf8'), PREVIEW_HEADERS);
    assert.match(readFileSync(join(out, 'config.js'), 'utf8'), /"STAGING_PREVIEW": true/);
    assert.match(readFileSync(join(out, 'config.js'), 'utf8'), /"SAMPLE_INVENTORY": true/);
  });

  it('a preview build refuses to run without simulated inventory', async () => {
    const out = mkdtempSync(join(tmpdir(), 'go-preview-'));
    const code = await build({ GO_STAGING_PREVIEW: '1', GO_SAMPLE_INVENTORY: '0' }, out);
    assert.equal(code, 1);
    assert.equal(existsSync(join(out, 'index.html')), false);
  });

  it('a production build has no preview files, no noindex and no banner flag', async () => {
    const out = mkdtempSync(join(tmpdir(), 'go-prod-'));
    const code = await build({ GO_SAMPLE_INVENTORY: '1' }, out);
    assert.equal(code, 0);
    assert.equal(existsSync(join(out, 'robots.txt')), false);
    assert.equal(existsSync(join(out, '_headers')), false);
    const index = readFileSync(join(out, 'index.html'), 'utf8');
    assert.doesNotMatch(index, /noindex/);
    assert.match(index, /<title>GO<\/title>/);
    assert.match(readFileSync(join(out, 'config.js'), 'utf8'), /"STAGING_PREVIEW": false/);
  });

  it('a preview build contains no secret-like value', async () => {
    const out = mkdtempSync(join(tmpdir(), 'go-preview-secrets-'));
    assert.equal(await build({ GO_STAGING_PREVIEW: '1', GO_SAMPLE_INVENTORY: '1' }, out), 0);
    const banned = /service_role|sb_secret|PGPASSWORD|API_JWT_SECRET|GO_FIELD_KEY|DUFFEL_ACCESS_TOKEN|BEGIN [A-Z ]*PRIVATE KEY/i;
    for (const file of filesUnder(out)) {
      assert.doesNotMatch(readFileSync(file, 'utf8'), banned, `${file} must not contain a secret-like value`);
    }
  });
});
