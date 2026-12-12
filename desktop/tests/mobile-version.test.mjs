import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const Version = createRequire(import.meta.url)('../../src/js/version.js');
const sw = readFileSync(new URL('../../src/service-worker.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../src/index.html', import.meta.url), 'utf8');

test('sichtbare Version entspricht der Cache-Version des Service Workers', () => {
  const match = sw.match(/const CACHE_VERSION = '([^']+)'/);
  assert.ok(match, 'CACHE_VERSION fehlt');
  assert.equal(Version.cache, match[1]);
  assert.match(Version.stand, /^\d{4}-\d{2}-\d{2}$/);
});

test('version.js ist im Cache und vor app.js geladen, der Kopf hat den Platz', () => {
  assert.ok(sw.includes("'./js/version.js'"));
  assert.ok(html.indexOf('js/version.js') < html.indexOf('js/app.js'));
  assert.ok(html.includes('id="appVersion"'));
});
