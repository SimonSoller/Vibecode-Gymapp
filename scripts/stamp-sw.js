// Writes a content hash of all precached files into sw.js as VERSION.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION_LINE = /^const VERSION = '([^']*)';$/m;

export function readServiceWorker(root = ROOT) {
  const source = readFileSync(join(root, 'sw.js'), 'utf8');
  const list = source.match(/const PRECACHE = \[([\s\S]*?)\];/);
  const version = source.match(VERSION_LINE);
  if (!list || !version) throw new Error('sw.js: PRECACHE or VERSION not found');
  const precache = [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  return { source, precache, version: version[1] };
}

// './' is served by index.html.
export const toFile = (url) => (url === './' ? 'index.html' : url);

export function computeVersion(root = ROOT) {
  const { precache } = readServiceWorker(root);
  const missing = precache.map(toFile).filter((file) => !existsSync(join(root, file)));
  if (missing.length) throw new Error(`Missing precached files: ${missing.join(', ')}`);
  const hash = createHash('sha256');
  for (const url of precache) {
    const content = readFileSync(join(root, toFile(url)));
    hash.update(`${url}\0${content.length}\0`).update(content);
  }
  return hash.digest('hex').slice(0, 12);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = computeVersion();
  const { source } = readServiceWorker();
  writeFileSync(join(ROOT, 'sw.js'), source.replace(VERSION_LINE, `const VERSION = '${version}';`));
  console.log(`sw.js stamped: ${version}`);
}
