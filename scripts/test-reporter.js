// A reporter for node:test that says little while all is well and everything needed when not:
// one line of totals; for each failure its place, name, message and the first frames inside the repository.
// TEST_SLOWEST=10 adds the slowest tests. The runner (test.js) leaves this reporter out for TEST_FULL=1.
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAX_LINES = 80;
const MAX_WIDTH = 400;
const FRAMES = 4;

const local = (file) => (file ? relative(ROOT, file) || file : '');

/** Cuts only what is huge; the start of the message, which says what went wrong, always stays. */
function clip(text) {
  // Colours and the frames of node itself say nothing.
  const lines = String(text).replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+$/, '').split('\n')
    .filter((line) => !/^\s+at .*\(?node:|^Node\.js v/.test(line))
    .map((line) => (line.length > MAX_WIDTH ? `${line.slice(0, MAX_WIDTH)} …` : line));
  if (lines.length <= MAX_LINES) return lines;
  return [...lines.slice(0, MAX_LINES - 10), `… ${lines.length - MAX_LINES} lines left out (TEST_FULL=1) …`, ...lines.slice(-10)];
}

/** The stack frames inside the repository as "path:line:column". */
function framesOf(stack) {
  const found = [];
  for (const line of String(stack ?? '').split('\n')) {
    const at = line.match(/^\s+at (?:.*?\()?((?:file:\/\/)?\/[^():]+):(\d+):(\d+)\)?$/);
    if (!at) continue;
    const file = at[1].startsWith('file://') ? fileURLToPath(at[1]) : at[1];
    if (!file.startsWith(ROOT) || file.includes(`${sep}node_modules${sep}`)) continue;
    found.push(`${local(file)}:${at[2]}:${at[3]}`);
  }
  return found;
}

/** One failed test (or hook or file) as lines of text. `file` is the test file, if known. */
function describe({ data, file }) {
  const { error } = data.details;
  const cause = error.cause;
  const frames = framesOf(cause?.stack);
  // The place in the test file; tests registered by a helper say the helper as their own place.
  const own = frames.find((frame) => /\.test\.\w+:/.test(frame));
  const where = own?.replace(/:\d+$/, '')
    ?? (file && file !== data.file ? local(file) : `${local(data.file)}:${data.line}`);
  const name = data.name.startsWith(sep) ? local(data.name) : data.name;
  const message = typeof cause === 'object' && cause?.message ? cause.message : error.message;
  const lines = [`✖ ${where}  ${name}`];
  if (error.failureType && error.failureType !== 'testCodeFailure') lines.push(`  (${error.failureType})`);
  for (const line of clip(message)) lines.push(`  ${line}`);
  for (const frame of frames.slice(0, FRAMES)) lines.push(`    at ${frame}`);
  return lines;
}

export default async function* report(source) {
  const failures = [];
  const skipped = [];
  const notes = [];
  const durations = [];
  const output = new Map(); // test file -> what it printed, shown only if the file fails
  let pending = []; // results of the file that is reporting just now
  let totals = null;
  const slowest = Number(process.env.TEST_SLOWEST) || 0;

  const close = (file) => {
    for (const result of pending) result.file = file;
    pending = [];
  };

  for await (const { type, data } of source) {
    if (type === 'test:pass' || type === 'test:fail') {
      const result = { data };
      pending.push(result);
      if (data.skip !== undefined) skipped.push({ result, how: 'skipped', why: data.skip });
      else if (data.todo !== undefined) skipped.push({ result, how: 'todo', why: data.todo });
      else {
        if (data.details.type !== 'suite') durations.push({ result, ms: data.details.duration_ms });
        // A parent that only failed because of its subtests says nothing of its own.
        const message = data.details.error?.message ?? '';
        if (type === 'test:fail' && !/^\d+ subtests? failed$/.test(message)) failures.push(result);
      }
    } else if (type === 'test:stderr' || type === 'test:stdout') {
      output.set(data.file, (output.get(data.file) ?? '') + data.message);
    } else if (type === 'test:diagnostic') {
      // Errors outside of any test (late rejections, uncaught exceptions) arrive as diagnostics.
      if (/^(Error|Warning)\b/.test(data.message)) notes.push(`${local(data.file)}: ${data.message}`);
    } else if (type === 'test:summary') {
      if (data.file) close(data.file);
      else totals = data;
    }
  }

  const lines = [];
  const printed = new Set();
  for (const failure of failures) {
    const { data } = failure;
    // A file that fails as a whole (syntax error, crash on load, exit) only says "test failed": its output says why.
    const wholeFile = data.details.error.message === 'test failed';
    if (wholeFile) failure.file = data.file;
    lines.push(...describe(failure));
    const file = failure.file ?? data.file;
    const printedByFile = output.get(file) ?? output.get(local(file));
    if (printedByFile && !printed.has(printedByFile)) {
      printed.add(printedByFile);
      lines.push('  Output of the file:', ...clip(printedByFile).map((line) => `  | ${line}`));
    }
  }
  for (const note of notes) lines.push('! Outside of the tests:', ...clip(note).map((line) => `  ${line}`));
  for (const { result, how, why } of skipped) {
    const reason = typeof why === 'string' ? `: ${why}` : '';
    lines.push(`- ${how}: ${result.data.name} (${local(result.file ?? result.data.file)})${reason}`);
  }
  if (slowest) {
    lines.push(`Slowest ${slowest}:`);
    for (const { result, ms } of durations.sort((a, b) => b.ms - a.ms).slice(0, slowest)) {
      lines.push(`  ${(ms / 1000).toFixed(1)} s  ${result.data.name} (${local(result.file ?? result.data.file)})`);
    }
  }
  if (totals) {
    const { tests, passed, failed, cancelled, skipped: skips, todo } = totals.counts;
    const parts = [`${tests} tests`, `${passed} pass`, `${failed + cancelled} fail`, `${skips} skipped`];
    if (todo) parts.push(`${todo} todo`);
    parts.push(`${(totals.duration_ms / 1000).toFixed(1)} s`);
    lines.push(`${totals.success && !failures.length ? '✔' : '✖'} ${parts.join(', ')}`);
    if (!totals.success && !failures.length) lines.push('✖ The run failed without a failed test: see TEST_FULL=1.');
  } else lines.push('✖ The run ended without totals: see TEST_FULL=1.');
  yield `${lines.join('\n')}\n`;
}
