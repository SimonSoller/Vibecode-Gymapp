// Shared setup of the browser tests: static server, browser, pages that fail on any error, seeding through
// the app's own file inputs and lookups by what a user sees (roles and names, not classes).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const BASE = '/Vibecode-Gymapp/';
export const MISSING = 'Playwright fehlt, Browser-Tests übersprungen. Installieren: npm install -g playwright && npx playwright install chromium';

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    try {
      const global = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return require(join(global, 'playwright'));
    } catch {
      return null;
    }
  }
}

export const playwright = loadPlaywright();

export const DEVICES = ['iPhone 13', 'Pixel 7'];
export const IPHONE = DEVICES[0];
export const ANDROID = DEVICES[1];
/** The fixed "today" of most tests, a Friday. */
export const NOW = '2026-03-20T10:00:00+01:00';

// ---------- Server ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

/**
 * Serves the repository under BASE, as GitHub Pages does. `server.overrides` maps a path below BASE to
 * content served instead of the file, and `server.down` cuts every connection.
 */
export async function startServer(root = ROOT) {
  const state = { overrides: new Map(), down: false };
  const realRoot = await realpath(root);
  const server = createServer(async (request, response) => {
    if (state.down) {
      request.socket.destroy();
      return;
    }
    const fail = (status) => response.writeHead(status, { 'content-type': 'text/plain' }).end(String(status));
    try {
      const path = decodeURIComponent(request.url.split('?')[0]);
      if (!path.startsWith(BASE)) return fail(404);
      const relative = path.slice(BASE.length) || 'index.html';
      let body = state.overrides.get(relative);
      if (body === undefined) {
        const file = resolve(realRoot, relative);
        if (!file.startsWith(realRoot + sep) || relative.split('/').some((part) => part.startsWith('.'))) return fail(403);
        if (!(await realpath(file)).startsWith(realRoot + sep)) return fail(403);
        body = await readFile(file);
      }
      response.writeHead(200, {
        'content-type': TYPES[extname(relative)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      }).end(body);
    } catch {
      fail(404);
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return Object.assign(state, {
    origin,
    url: origin + BASE,
    close: () => {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  });
}

// ---------- Browser ----------

// The app ignores taps on a page that has only just appeared (a guard against double taps). A person is
// never that fast, a test is: every click() therefore waits first. Double clicks and page.mouse do not.
const GUARD_MS = 350;

/** Resolves once a tap counts again. The wait itself runs outside the page, whose clock may stand still. */
async function tapsCount(page) {
  const left = await page.evaluate((guard) => guard - (performance.now() - (window.__test?.movedAt ?? -Infinity)), GUARD_MS + 20);
  if (left > 0) await new Promise((done) => setTimeout(done, left));
}

let patched = false;
function patchClicks(page) {
  if (patched) return;
  patched = true;
  const locator = Object.getPrototypeOf(page.locator('html'));
  const { click } = locator;
  locator.click = async function guardedClick(options) {
    await this.waitFor({ state: 'visible', timeout: options?.timeout });
    await tapsCount(this.page());
    return click.call(this, options);
  };
}

let shared = null; // one server and browser per test file

async function environment() {
  shared ||= (async () => {
    const server = await startServer();
    const browser = await playwright.chromium.launch();
    return { server, browser };
  })();
  return shared;
}

if (playwright) {
  after(async () => {
    if (!shared) return;
    const { server, browser } = await shared;
    await browser.close();
    await server.close();
  });
}

// Runs in the page before the app.
function instrument() {
  const log = { csp: [], navigations: [], shared: [], vibrations: [], pops: 0, toggles: 0, writes: 0, movedAt: -Infinity };
  window.__test = log;
  document.addEventListener('securitypolicyviolation', (e) => log.csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  window.addEventListener('popstate', () => { log.pops += 1; });
  document.addEventListener('toggle', () => { log.toggles += 1; }, true);
  // When another screen last appeared: a new history entry, the back gesture or another main heading.
  const moved = () => { log.movedAt = performance.now(); };
  window.addEventListener('popstate', moved, true);
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name].bind(history);
    history[name] = (...args) => { original(...args); moved(); };
  }
  // Also when another block of the workout is the open one, or an exercise of it is gone or swapped.
  let title = null;
  new MutationObserver(() => {
    const folded = [...document.querySelectorAll('main .block.folded')].map((el) => el.dataset.key);
    const exercises = [...document.querySelectorAll('main .block h2')].map((el) => el.textContent);
    const now = `${document.querySelector('main h1')?.textContent} ${folded} ${exercises}`;
    if (now !== title) moved();
    title = now;
  }).observe(document, { subtree: true, childList: true, characterData: true });
  // Requests to leave for another app; the event fires synchronously within the call that asks.
  window.navigation?.addEventListener('navigate', (e) => {
    if (e.destination.url.startsWith('shortcuts:')) log.navigations.push(e.destination.url);
  });
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (pattern) => { log.vibrations.push(pattern); return true; } });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => window.__shareMode !== 'download' });
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async ({ files }) => {
      if (window.__shareMode === 'cancel') throw new DOMException('cancelled', 'AbortError');
      for (const file of files) log.shared.push({ name: file.name, type: file.type, text: await file.text() });
    },
  });
  // Counts open database transactions, so that a test can wait until everything is written.
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    log.writes += 1;
    let open = true;
    const end = () => { if (open) { open = false; log.writes -= 1; } };
    for (const type of ['complete', 'abort']) tx.addEventListener(type, end);
    return tx;
  };
}

/**
 * A fresh profile with one page, not yet loaded. options: device, serviceWorker (false), clock:
 * 'fixed' (default, Date stands still at `now`), 'install' (timers can be run forward) or 'real'; server.
 */
export async function openProfile({ device = ANDROID, serviceWorker = false, clock = 'fixed', now = NOW, server } = {}) {
  const env = await environment();
  const context = await env.browser.newContext({
    ...playwright.devices[device],
    defaultBrowserType: undefined,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    serviceWorkers: serviceWorker ? 'allow' : 'block',
    acceptDownloads: true,
  });
  context.setDefaultTimeout(8000);
  await context.addInitScript(instrument);
  const page = await context.newPage();
  patchClicks(page);
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    const text = message.text();
    // Desktop Chromium has no handler for the iPhone's Shortcuts app.
    if (message.type() === 'error' && !(device === IPHONE && text.includes('shortcuts://'))) errors.push(`console: ${text}`);
  });
  if (clock === 'fixed') await page.clock.setFixedTime(new Date(now));
  if (clock === 'install') await page.clock.install({ time: new Date(now) });
  const app = new App(page, context, server ?? env.server, device);
  app.errors = errors;
  return app;
}

/** Closes the profile and fails on anything that went wrong in the page. */
export async function closeProfile(app) {
  const csp = await app.page.evaluate(() => window.__test?.csp ?? []).catch(() => []);
  await app.context.close();
  assert.deepEqual([...app.errors, ...csp.map((v) => `CSP: ${v}`)], [], 'no errors in the page');
}

/** A test with its own profile: fn(app, t). Options as for openProfile, plus `todo`, `load: false`. */
export function appTest(name, options, fn) {
  if (typeof options === 'function') [options, fn] = [{}, options];
  if (!playwright) return;
  const { todo, load = true, ...profile } = options;
  test(name, { todo, timeout: 45000 }, async (t) => {
    const app = await openProfile(profile);
    try {
      if (load) await app.load();
      await fn(app, t);
    } catch (error) {
      await app.context.close();
      if (app.errors.length) error.message += `\nErrors in the page:\n${app.errors.join('\n')}`;
      throw error;
    }
    await closeProfile(app);
  });
}

/** The same test on both device profiles. */
export function onBoth(name, options, fn) {
  if (typeof options === 'function') [options, fn] = [{}, options];
  for (const device of DEVICES) appTest(`${name} [${device}]`, { ...options, device }, fn);
}

// ---------- The app as a user sees it ----------

export class App {
  constructor(page, context, server, device) {
    Object.assign(this, { page, context, server, device });
  }

  /** For gestures other than click(): waits until the app takes taps again. */
  tapsCount() {
    return tapsCount(this.page);
  }

  /**
   * Touches the screen with fingers that move from one place to another: `from` and `to` list a point per
   * finger. Real touch events, so that the browser applies touch-action to them. `step` is the time between
   * two moves, `rest` the time the finger stays before it lifts; `end: null` leaves it on the screen.
   */
  async touch(from, to, { moves = 10, step = 16, rest = 0, end = 'touchEnd', atOnce = false } = {}) {
    const cdp = this.cdp ??= await this.context.newCDPSession(this.page);
    const send = (type, part) => cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: part === null ? [] : from
        .map(([x, y], id) => ({ id, x: x + (to[id][0] - x) * part, y: y + (to[id][1] - y) * part })),
    });
    // `atOnce` sends every event without waiting for the one before: a flick stays quick however busy the
    // machine is, as the speed of the finger is measured between the events.
    const sent = [send('touchStart', 0)];
    const passed = async () => { if (!atOnce) await sent.at(-1); };
    await passed();
    for (let i = 1; i <= moves; i += 1) {
      sent.push(send('touchMove', i / moves));
      await passed();
      if (step) await this.page.waitForTimeout(step);
    }
    if (rest) await this.page.waitForTimeout(rest);
    if (end) sent.push(send(end, null));
    await Promise.all(sent);
  }

  async load() {
    await this.page.goto(this.server.url);
    await this.ready();
  }

  async reload() {
    await this.settle();
    await this.page.reload();
    await this.ready();
  }

  async ready() {
    await this.heading().first().waitFor();
  }

  /** Waits until everything the app stores has been written. */
  async settle() {
    await this.page.waitForFunction(() => window.__test.writes === 0);
  }

  heading(name, level = 1) {
    return this.page.getByRole('heading', name === undefined ? { level } : { name, level, exact: true });
  }

  button(name, root = this.page) {
    return root.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
  }

  async click(name, root) {
    await this.button(name, root).click();
  }

  field(name, root = this.page) {
    return root.getByRole('textbox', { name, exact: true });
  }

  main() {
    return this.page.getByRole('main');
  }

  dialog() {
    return this.page.getByRole('dialog');
  }

  /** The rows of the list of trainings, without the headings of the months. */
  trainings() {
    return this.main().getByRole('button', { name: /^\S\S\., \d\d\.\d\d\.\d{4}, / });
  }

  /** Presses a button of the open dialog and waits for that dialog to close. */
  async answer(label) {
    const title = await this.dialog().last().getByRole('heading').first().textContent();
    await this.click(label, this.dialog().last());
    await this.page.getByRole('dialog', { name: title, exact: true }).waitFor({ state: 'detached' });
  }

  async tab(name) {
    // The training tab says more while a workout runs behind another one.
    await this.click(new RegExp(`^${name}(,|$)`), this.page.getByRole('navigation', { name: 'Bereiche' }));
    await this.heading(name === 'Training' ? undefined : name).first().waitFor();
  }

  /** The smallest part of the page holding this exercise's heading and its sets. */
  exercise(name) {
    return this.page.locator('main *')
      .filter({ has: this.page.getByRole('heading', { name, exact: true }) })
      .filter({ has: this.page.getByRole('button', { name: /abhaken|wieder öffnen|bearbeiten:|schließen:/ }) })
      .last();
  }

  /** The row button of a set: „Satz 1“ or „Aufwärmsatz“ (with index). */
  set(exercise, name, index = 0) {
    return this.exercise(exercise).getByRole('button', { name: new RegExp(`^${name} (ändern|schließen|bearbeiten):`) }).nth(index);
  }

  /** Opens the block of an exercise of the workout if it is folded. Its first open set is then the next one. */
  async show(exercise) {
    const folded = this.button(new RegExp(`^${escape(exercise)} aufklappen:`));
    // The exercise may have only just appeared.
    await folded.or(this.exercise(exercise)).first().waitFor();
    if (await folded.count()) await folded.click();
  }

  async check(exercise, name, index = 0) {
    await this.show(exercise);
    await this.exercise(exercise).getByRole('button', { name: `${name} abhaken`, exact: true }).nth(index).click();
  }

  /**
   * The text of all set rows of an exercise: name, values and the hint below. A folded block is opened for
   * this and the one open before again.
   */
  async sets(exercise) {
    const open = this.main().locator('article:not(.folded) h2').first();
    const folded = this.button(new RegExp(`^${escape(exercise)} aufklappen:`));
    await folded.or(this.exercise(exercise)).first().waitFor();
    const back = await folded.count() && await open.count() ? await open.textContent() : null;
    await this.show(exercise);
    const list = await this.setTexts(exercise);
    if (back) await this.show(back);
    return list;
  }

  async setTexts(exercise) {
    const rows = this.exercise(exercise).getByRole('button', { name: /^(Satz \d+|Aufwärmsatz) (ändern|schließen|bearbeiten):/ });
    // An exercise may have been added a moment ago.
    await rows.first().waitFor();
    const labels = await rows.evaluateAll((list) => list.map((el) => el.getAttribute('aria-label') ?? el.textContent));
    return labels.map((label) => label.replace(/ (ändern|schließen|bearbeiten):/, ':'));
  }

  /** The note field of an exercise, asked for first if the note is still empty. */
  async note(exercise) {
    await this.show(exercise);
    const part = this.exercise(exercise);
    const add = this.button('+ Notiz', part);
    // The exercise may have only just appeared.
    await add.or(this.field('Notiz', part)).waitFor();
    if (await add.count()) await add.click();
    return this.field('Notiz', part);
  }

  /** The sets whose empty tick has its ring in the accent colour: the one to do next. */
  async highlighted(exercises) {
    const accent = await this.main().evaluate((main) => {
      const probe = main.appendChild(document.createElement('i'));
      probe.style.color = 'var(--accent)';
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    });
    const found = [];
    for (const name of exercises) {
      const ticks = this.exercise(name).getByRole('button', { name: /^(Satz \d+|Aufwärmsatz) abhaken$/ });
      const marked = await ticks.evaluateAll((list, color) => list
        .filter((el) => getComputedStyle(el.querySelector('.tick')).borderTopColor === color)
        .map((el) => el.closest('li').querySelector('button[aria-expanded]').getAttribute('aria-label')
          .split(' ändern')[0].split(' schließen')[0]), accent);
      found.push(...marked.map((set) => `${name}: ${set}`));
    }
    return found;
  }

  /** Clicks a button that opens a file picker and hands it a file. */
  async chooseFile(button, name, content) {
    const chooser = this.page.waitForEvent('filechooser');
    await this.click(button);
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  }

  /** Imports a plan and trainings through the settings tab, then returns to the start page. */
  async seed({ plan = demoPlan(), sessions = [] } = {}) {
    await this.tab('Einstellungen');
    if (plan) {
      await this.chooseFile('Plan importieren', 'plan.json', plan);
      await this.page.getByRole('status').filter({ hasText: 'geladen' }).waitFor();
    }
    if (sessions.length) {
      await this.chooseFile('Trainings importieren', 'trainings.json', historyFile(sessions));
      await this.page.getByRole('status').filter({ hasText: 'hinzugefügt' }).waitFor();
    }
    await this.tab('Training');
    await this.settle();
  }

  /** The choice of a routine on the start screen. */
  routine(name) {
    return this.page.getByRole('radio', { name });
  }

  async start(routine) {
    if (routine) await this.routine(new RegExp(`^${escape(routine)}`)).click();
    await this.click('Training starten');
    await this.button('Beenden').waitFor();
  }

  /** The files handed to the share sheet so far. */
  files() {
    return this.page.evaluate(() => window.__test.shared);
  }

  async shareFile(button) {
    const before = (await this.files()).length;
    await this.click(button);
    await this.page.waitForFunction((n) => window.__test.shared.length > n, before);
    return (await this.files()).at(-1);
  }

  /**
   * Unfolds a section by its title. The app learns of it by an event that follows the tap; only then is
   * the section sure to stay open while the page updates.
   */
  async unfold(title) {
    const before = await this.page.evaluate(() => window.__test.toggles);
    await this.page.getByText(title, typeof title === 'string' ? { exact: true } : {}).click();
    await this.page.waitForFunction((n) => window.__test.toggles > n, before);
  }

  /** The back gesture; waits until the app has seen it (`events` popstate events). */
  async back(events = 1) {
    const before = await this.page.evaluate(() => window.__test.pops);
    await this.page.evaluate(() => history.back());
    await this.page.waitForFunction((n) => window.__test.pops >= n, before + events);
  }

  scrollTop() {
    return this.main().evaluate((el) => el.scrollTop);
  }
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- Invented data ----------

export const demoPlan = () => JSON.parse(readFileSync(join(ROOT, 'demo-plan.json'), 'utf8'));

export const historyFile = (sessions) => ({
  type: 'workout-tracker-history', schemaVersion: 1, createdAt: NOW, plan: null, sessions, active: null,
});

export const backupFile = ({ plan = demoPlan(), sessions = [], active = null, ...rest } = {}) => ({
  type: 'workout-tracker-backup', schemaVersion: 1, createdAt: NOW, plan, sessions, active, ...rest,
});

/** A time `days` before NOW. */
export const daysAgo = (days) => new Date(Date.parse(NOW) - days * 86400000).toISOString();

/**
 * A finished training of a demo routine. `done` lists per exercise id the work sets as [weight, value, rir];
 * each id takes its own slot of the routine or, if it has none, a block of its own.
 */
export function training({ id, date, routine = 'demo-kurz', bodyweight = null, done, notes = {} }) {
  const plan = demoPlan();
  const { name: routineName } = plan.routines.find((r) => r.id === routine);
  const slots = Object.entries(done).map(([exerciseId, list]) => {
    const e = plan.exercises.find((x) => x.id === exerciseId);
    const entry = {
      exerciseId,
      exerciseName: e.name,
      loadType: e.loadType,
      metric: e.metric,
      range: e.range,
      restSeconds: e.restSeconds,
      plannedSets: list.length,
      note: notes[exerciseId] ?? '',
      sets: list.map(([weight, value, rir = null]) => (
        { type: 'work', weight, value, rir, done: true, action: null, suggestion: null, previous: null })),
    };
    return { options: [exerciseId], setCount: null, entry };
  });
  return {
    schemaVersion: 1,
    id,
    startedAt: date,
    endedAt: new Date(Date.parse(date) + 45 * 60000).toISOString(),
    planName: plan.name,
    routineId: routine,
    routineName,
    bodyweight,
    blocks: slots.map((slot) => ({ slots: [slot] })),
  };
}
