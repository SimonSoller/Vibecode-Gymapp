// Runs the tests with the short reporter (test-reporter.js).
//
//   node scripts/test.js unit
//   node scripts/test.js browser [name …] [--changed] [--slowest[=10]]
//
// The browser files start largest first, so that no long one is left running alone at the end.
// A name picks the browser test files whose name contains it; --changed picks those that changes since
// origin/main can affect. --test-name-pattern=… works as with node. TEST_FULL=1 gives node's own full
// output (TAP), TEST_CONCURRENCY the number of test files run at once.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { run } from 'node:test';
import { tap } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';
import report from './test-reporter.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONCURRENCY = 12;
const [kind, ...args] = process.argv.slice(2);
if (kind !== 'unit' && kind !== 'browser') {
  console.error('Usage: node scripts/test.js unit|browser [name …] [--changed] [--slowest[=10]]');
  process.exit(2);
}

const folder = kind === 'unit' ? 'tests' : 'tests/browser';
const all = readdirSync(join(ROOT, folder))
  .filter((name) => (kind === 'unit' ? /\.test\.[^.]+$/ : /\.test\.js$/).test(name))
  .sort()
  .map((name) => `${folder}/${name}`);

const names = [];
const patterns = [];
let changed = false;
for (const arg of args) {
  if (arg === '--changed') changed = true;
  else if (/^--slowest(=\d+)?$/.test(arg)) process.env.TEST_SLOWEST = arg.split('=')[1] ?? '10';
  else if (arg.startsWith('--test-name-pattern=')) patterns.push(arg.slice(arg.indexOf('=') + 1));
  else if (arg.startsWith('-')) {
    console.error(`Unknown option ${arg}.`);
    process.exit(2);
  } else names.push(arg);
}

/** The files a file imports by a relative path, and what those import. */
function imports(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  let source = '';
  try {
    source = readFileSync(join(ROOT, file), 'utf8');
  } catch {
    return seen; // deleted: still counts as imported
  }
  for (const [, path] of source.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    imports(relative(ROOT, resolve(ROOT, dirname(file), path)), seen);
  }
  return seen;
}

/**
 * The browser test files that the changes since origin/main (committed or not) can affect. The rule errs on
 * the side of running: documents and unit tests affect none; a file below tests/ or scripts/ affects the
 * tests that import it; anything else (every file of the app, package.json, the runner) affects all.
 */
function affected() {
  const git = (...list) => execFileSync('git', list, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .split('\0').filter(Boolean);
  let paths;
  try {
    paths = [
      ...git('diff', '--name-only', '--no-renames', '-z', 'origin/main'),
      ...git('ls-files', '--others', '--exclude-standard', '-z'),
    ];
  } catch {
    console.log('--changed: git cannot compare with origin/main, so all files run.');
    return all;
  }
  const graphs = all.map((file) => [file, imports(file)]);
  const picked = new Set();
  for (const path of paths) {
    if (path.endsWith('.md') || /^tests\/[^/]+\.test\.[^./]+$/.test(path)) continue;
    const users = graphs.filter(([, graph]) => graph.has(path)).map(([file]) => file);
    // A deleted test file has nothing left to run.
    if (!users.length && /^tests\/browser\/[^/]+\.test\.js$/.test(path)) continue;
    const runner = path === 'scripts/test.js' || path === 'scripts/test-reporter.js';
    if (runner || !/^(tests|scripts)\//.test(path)) {
      console.log(`--changed: ${path} can affect every test, so all files run.`);
      return all;
    }
    for (const file of users) picked.add(file);
  }
  return all.filter((file) => picked.has(file));
}

let files = all;
if (names.length || changed) {
  const picked = new Set();
  for (const name of names) {
    const wanted = basename(name).replace(/(\.test)?\.js$/, '');
    const found = all.filter((file) => basename(file).replace(/\.test\.[^.]+$/, '').includes(wanted));
    if (!found.length) {
      console.error(`No ${kind} test file matches "${name}".`);
      process.exit(1);
    }
    for (const file of found) picked.add(file);
  }
  if (changed) for (const file of affected()) picked.add(file);
  files = all.filter((file) => picked.has(file));
  if (!files.length) {
    console.log('No test file is affected: nothing to run.');
    process.exit(0);
  }
  console.log(`${files.length} of ${all.length} test files: ${files.map((file) => basename(file, '.test.js')).join(' ')}`);
}

process.chdir(ROOT);
const size = (file) => statSync(file).size;
if (kind === 'browser') files = [...files].sort((a, b) => size(b) - size(a));
// TEST_SLOWEST is read by the reporter.
const stream = run({
  files,
  concurrency: kind === 'browser' ? Number(process.env.TEST_CONCURRENCY) || CONCURRENCY : true,
  ...(patterns.length && { testNamePatterns: patterns }),
});
// Unlike `node --test`, run() leaves the exit code to its caller: failed until the totals say otherwise.
process.exitCode = 1;
stream.on('test:summary', ({ file, success }) => {
  if (!file && success) process.exitCode = 0;
});
stream.compose(process.env.TEST_FULL ? tap : report).pipe(process.stdout);
