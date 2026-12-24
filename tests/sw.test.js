import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeVersion, readServiceWorker, ROOT, toFile } from '../scripts/stamp-sw.js';

const { precache, version } = readServiceWorker();
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));

test('every precached file exists', () => {
  const missing = precache.map(toFile).filter((file) => !existsSync(join(ROOT, file)));
  assert.deepEqual(missing, []);
});

test('every app script and icon is precached', () => {
  const list = (dir, pattern) => readdirSync(join(ROOT, dir))
    .filter((name) => pattern.test(name))
    .map((name) => (dir === '.' ? name : `${dir}/${name}`));
  const needed = [
    ...list('.', /\.(js|css|html|webmanifest)$/).filter((file) => file !== 'sw.js'),
    ...list('ui', /\.js$/),
    ...list('icons', /\.(svg|png)$/),
    ...manifest.icons.map((icon) => icon.src),
    'demo-plan.json',
  ];
  assert.deepEqual(needed.filter((file) => !precache.includes(file)), []);
});

test('precache URLs are relative (app runs under a subpath)', () => {
  assert.deepEqual(precache.filter((url) => url.startsWith('/') || url.includes(':')), []);
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
});

test('VERSION stamp is current (run `npm run stamp`)', () => {
  assert.ok(!precache.includes('sw.js'), 'sw.js must not hash itself');
  assert.equal(version, computeVersion());
});
