// What the tests of the AI summary share: the fake Google and the ways through the app. The key is obviously fake.
import assert from 'node:assert/strict';
import { daysAgo, training } from './helpers.js';

export const GOOGLE = 'https://generativelanguage.googleapis.com/**';
export const KEY = 'test-key';
export const POINTS = { strong: 'Kniebeuge lief stark.', watch: 'Nichts Auffälliges.', next: 'Nimm 32,5 kg für 8 Wiederholungen.' };

export const model = (id, displayName) => ({ name: `models/${id}`, displayName, supportedGenerationMethods: ['generateContent'] });
export const MODELS = [model('gemini-helium', 'Gemini Helium'), model('gemini-4-hydrogen', 'Gemini 4 Hydrogen'),
  model('gemini-3-flash-lite', 'Gemini 3 Flash-Lite'), model('gemini-9-pro', 'Gemini 9 Pro')];
export const HELIUM = 'gemini-helium';
export const HYDROGEN = 'gemini-4-hydrogen';

/**
 * A fake Google on the app's context. `calls` are the requests made. `plan(n, model)` says what becomes of the
 * n-th request for an answer: {status} refuses it, {failed: code} ends it in an error, {pending: true} never ends
 * it, {lose: true} takes it and cuts off the reply (after `before`), {silent: true} never replies, {noId: true}
 * replies without an id; nothing answers it. `hold()` keeps every answer unfinished until released, `down` cuts
 * the connection, `generateStatus` refuses the requests that are waited for.
 */
export async function google(app, { plan } = {}) {
  const fake = {
    calls: [], prompts: [], keys: [KEY], used: [], down: false, dropped: 0, points: POINTS, held: false,
    plan, gate: null, asking: 0, most: 0,
  };
  fake.hold = () => {
    fake.held = true;
    return () => { fake.held = false; };
  };
  /** The requests for an answer, by model. */
  fake.posts = () => fake.calls.filter((c) => c.startsWith('ask ')).map((c) => c.slice(4));
  const made = []; // the outcome of each interaction
  await app.context.route(GOOGLE, async (route) => {
    const request = route.request();
    if (fake.down) {
      fake.dropped += 1;
      return route.abort('internetdisconnected');
    }
    const url = new URL(request.url());
    const path = url.pathname.replace('/v1beta/', '');
    const key = request.headers()['x-goog-api-key'];
    assert.ok(!request.url().includes(key), 'no key in the address');
    assert.equal(request.headers()['api-revision'], undefined);
    const answer = (status, body) => route.fulfill({
      status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body),
    }).catch(() => {}); // the app may have given the request up
    if (!fake.keys.includes(key)) {
      fake.calls.push('refused');
      return answer(400, { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } });
    }
    if (path === 'models') {
      fake.calls.push('models');
      return answer(200, { models: MODELS });
    }
    const [, id, action] = path.match(/^interactions\/v1_(\d+)(\/cancel)?$/) ?? [];
    if (id) {
      const method = request.method();
      fake.calls.push(`${action ? 'cancel' : method === 'DELETE' ? 'delete' : 'look'} ${id}`);
      fake.used.push(key);
      if (method !== 'GET') return answer(200, {});
      fake.asking += 1;
      fake.most = Math.max(fake.most, fake.asking);
      await fake.gate;
      fake.asking -= 1;
      const outcome = made[id - 1];
      if (fake.held || outcome.pending) return answer(200, { status: 'in_progress' });
      if (outcome.failed) return answer(200, { status: 'failed', errors: [{ code: outcome.failed }] });
      const text = JSON.stringify(fake.points);
      return answer(200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] });
    }
    const body = request.postDataJSON();
    if (path === 'interactions') {
      fake.calls.push(`ask ${body.model}`);
      fake.prompts.push(body.input);
      const outcome = fake.plan?.(made.length, body.model) ?? {};
      made.push(outcome);
      await outcome.before?.();
      if (outcome.lose) return route.abort('connectionreset').catch(() => {});
      if (outcome.silent) return undefined;
      if (outcome.noId) return answer(200, {});
      return outcome.status ? answer(outcome.status, {}) : answer(200, { id: `v1_${made.length}`, status: 'in_progress' });
    }
    fake.calls.push(`generate ${path.match(/models\/(.*):/)[1]}`);
    while (fake.held) await new Promise((done) => { setTimeout(done, 50); });
    if (fake.generateStatus) return answer(fake.generateStatus, {});
    return answer(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(fake.points) }] } }] });
  });
  return fake;
}

// Chromium reports every refused request on the console by itself.
export const expectRefusals = (app) => {
  const failed = app.errors.filter((e) => !e.includes('Failed to load resource'));
  app.errors.length = 0;
  app.errors.push(...failed);
};

export const toggle = (app) => app.page.getByRole('switch', { name: 'Nach jedem Training' });
export const card = (app) => app.page.locator('section').filter({ has: app.page.getByRole('heading', { name: 'KI-Zusammenfassung' }) })
  .filter({ hasNot: app.page.getByRole('switch') });
export const testButton = (app) => app.button('Mit letztem Training testen');
export const result = (app) => app.page.locator('.test-result');

export async function turnOn(app, key = KEY) {
  await app.tab('Einstellungen');
  await toggle(app).click();
  await app.field('Schlüssel').fill(key);
  await app.settle();
  await app.tab('Training');
}

/** Trains one set of the short routine and finishes. */
export async function train(app) {
  await app.start('Ganzkörper (kurz)');
  await app.check('Kniebeuge', 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');
  await app.heading('Ganzkörper (kurz)').waitFor();
}

// The network coming back makes the app look at once, instead of at its next turn.
export const look = (app) => app.page.evaluate(() => window.dispatchEvent(new Event('online')));

/** Looks until `seen` holds. */
export async function until(app, seen, what) {
  for (let i = 0; i < 60; i += 1) {
    if (await seen()) return;
    await look(app);
    await app.page.waitForTimeout(100);
  }
  assert.fail(`never: ${what}`);
}

export const appears = (app, locator, what) => until(app, () => locator.first().isVisible(), what);

export const shown = async (app, points = POINTS) => {
  for (const text of Object.values(points)) await appears(app, card(app).getByText(text), text);
};

// Waits without looking.
export async function eventually(seen, what) {
  for (let i = 0; i < 100; i += 1) {
    if (seen()) return;
    await new Promise((done) => { setTimeout(done, 50); });
  }
  assert.fail(`never: ${what}`);
}

export const old = (days, extra) => ({
  ...training({ id: `k${days}`, date: daysAgo(days), bodyweight: 80, done: { 'demo-kniebeuge': [[30, 8, 1]] } }), ...extra,
});

export const stored = (app) => app.page.evaluate(() => new Promise((done) => {
  const open = indexedDB.open('workout-tracker');
  open.onsuccess = () => {
    const get = open.result.transaction('kv').objectStore('kv').get('aiJobs');
    get.onsuccess = () => { open.result.close(); done(get.result ?? null); };
  };
}));

export const WORKING = 'Gemini Helium arbeitet daran. Das kann ein paar Minuten dauern. Du kannst die App solange schließen.';

export const visibility = (app, state) => app.page.evaluate((value) => {
  Object.defineProperty(document, 'visibilityState', { get: () => value, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
export const hide = (app) => visibility(app, 'hidden');
export const appear = (app) => visibility(app, 'visible');

export const takenOff = async (fake) => {
  await eventually(() => fake.calls.includes('delete 1'), 'deleted at Google');
  assert.ok(fake.calls.includes('cancel 1'));
};
