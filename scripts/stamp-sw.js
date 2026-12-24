// Raises BUILD in version.js and writes a content hash of all precached files into sw.js as VERSION.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD_LINE = /^export const BUILD = (\d+);$/m;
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

// One step above the released version on origin/main, however often this runs before a release.
function raiseBuild() {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const files = readServiceWorker().precache.map(toFile);
  let released;
  try {
    if (!git('diff', '--name-only', 'origin/main', '--', ...files)) return;
    released = git('show', 'origin/main:version.js').match(BUILD_LINE);
  } catch {
    return; // no released version to compare with
  }
  const file = join(ROOT, 'version.js');
  writeFileSync(file, readFileSync(file, 'utf8').replace(BUILD_LINE, `export const BUILD = ${Number(released[1]) + 1};`));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  raiseBuild();
  const version = computeVersion();
  const { source } = readServiceWorker();
  writeFileSync(join(ROOT, 'sw.js'), source.replace(VERSION_LINE, `const VERSION = '${version}';`));
  console.log(`sw.js stamped: ${version}`);
}
