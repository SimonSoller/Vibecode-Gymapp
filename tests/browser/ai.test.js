// The AI summary against a fake Google: the switch and the key, the card of a training, the test in the settings.
// The key is obviously fake and the answers are invented.
import assert from 'node:assert/strict';
import { appTest, backupFile, daysAgo, demoPlan, onBoth, training } from './helpers.js';

const GOOGLE = 'https://generativelanguage.googleapis.com/**';
const KEY = 'test-key';
const POINTS = { strong: 'Kniebeuge lief stark.', watch: 'Nichts Auffälliges.', next: 'Nimm 32,5 kg für 8 Wiederholungen.' };

const model = (id, displayName) => ({ name: `models/${id}`, displayName, supportedGenerationMethods: ['generateContent'] });
const MODELS = [model('gemini-helium', 'Gemini Helium'), model('gemini-4-hydrogen', 'Gemini 4 Hydrogen'),
  model('gemini-3-flash-lite', 'Gemini 3 Flash-Lite'), model('gemini-9-pro', 'Gemini 9 Pro')];
const HELIUM = 'gemini-helium';
const HYDROGEN = 'gemini-4-hydrogen';

/**
 * A fake Google on the app's context. `calls` are the requests made. `plan(n, model)` says what becomes of the
 * n-th request for an answer: {status} refuses it, {failed: code} ends it in an error, {pending: true} never ends
 * it, {lose: true} takes it and cuts off the reply (after `before`), {silent: true} never replies, {noId: true}
 * replies without an id; nothing answers it. `hold()` keeps every answer unfinished until released, `down` cuts
 * the connection, `generateStatus` refuses the requests that are waited for.
 */
async function google(app, { plan } = {}) {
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
const expectRefusals = (app) => {
  const failed = app.errors.filter((e) => !e.includes('Failed to load resource'));
  app.errors.length = 0;
  app.errors.push(...failed);
};

const toggle = (app) => app.page.getByRole('switch', { name: 'Nach jedem Training' });
const card = (app) => app.page.locator('section').filter({ has: app.page.getByRole('heading', { name: 'KI-Zusammenfassung' }) })
  .filter({ hasNot: app.page.getByRole('switch') });
const testButton = (app) => app.button('Mit letztem Training testen');
const result = (app) => app.page.locator('.test-result');

async function turnOn(app, key = KEY) {
  await app.tab('Einstellungen');
  await toggle(app).click();
  await app.field('Schlüssel').fill(key);
  await app.settle();
  await app.tab('Training');
}

/** Trains one set of the short routine and finishes. */
async function train(app) {
  await app.start('Ganzkörper (kurz)');
  await app.check('Kniebeuge', 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');
  await app.heading('Ganzkörper (kurz)').waitFor();
}

// The network coming back makes the app look at once, instead of at its next turn.
const look = (app) => app.page.evaluate(() => window.dispatchEvent(new Event('online')));

/** Looks until `seen` holds. */
async function until(app, seen, what) {
  for (let i = 0; i < 60; i += 1) {
    if (await seen()) return;
    await look(app);
    await app.page.waitForTimeout(100);
  }
  assert.fail(`never: ${what}`);
}

const appears = (app, locator, what) => until(app, () => locator.first().isVisible(), what);

const shown = async (app, points = POINTS) => {
  for (const text of Object.values(points)) await appears(app, card(app).getByText(text), text);
};

// Waits without looking.
async function eventually(seen, what) {
  for (let i = 0; i < 100; i += 1) {
    if (seen()) return;
    await new Promise((done) => { setTimeout(done, 50); });
  }
  assert.fail(`never: ${what}`);
}

const old = (days, extra) => ({
  ...training({ id: `k${days}`, date: daysAgo(days), bodyweight: 80, done: { 'demo-kniebeuge': [[30, 8, 1]] } }), ...extra,
});

const stored = (app) => app.page.evaluate(() => new Promise((done) => {
  const open = indexedDB.open('workout-tracker');
  open.onsuccess = () => {
    const get = open.result.transaction('kv').objectStore('kv').get('aiJobs');
    get.onsuccess = () => { open.result.close(); done(get.result ?? null); };
  };
}));

const WORKING = 'Gemini Helium arbeitet daran. Das kann ein paar Minuten dauern. Du kannst die App solange schließen.';

onBoth('the switch brings the key field, a training gets three points that are kept and backed up without the key', async (app) => {
  const fake = await google(app);
  await app.seed();
  await app.tab('Einstellungen');
  assert.equal(await app.field('Schlüssel').count(), 0);
  assert.equal(await testButton(app).count(), 0);
  await app.page.getByText('Kostenlos mit eigenem Schlüssel.').waitFor();
  await toggle(app).click();
  assert.ok(await toggle(app).isChecked());
  assert.ok(await testButton(app).isDisabled());
  await app.page.getByText('Danach löscht die App sie dort.').waitFor();
  const field = app.field('Schlüssel');
  await field.fill('test-kéy');
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert.ok(await testButton(app).isDisabled());
  await field.fill(` ${KEY} `);
  assert.equal(await field.getAttribute('aria-invalid'), null);
  assert.equal(await field.evaluate((el) => getComputedStyle(el).webkitTextSecurity), 'disc');
  await app.click('Anleitung zum Schlüssel');
  const link = app.dialog().getByRole('link', { name: 'Google AI Studio öffnen' });
  assert.equal(await link.getAttribute('href'), 'https://aistudio.google.com/apikey');
  await app.click('Schließen', app.dialog());
  await app.reload();
  await app.tab('Einstellungen');
  assert.ok(await toggle(app).isChecked());
  assert.equal(await field.inputValue(), KEY);
  assert.equal(fake.calls.length, 0, 'nothing is sent without a training');
  await app.tab('Training');

  await train(app);
  await shown(app);
  await card(app).getByText('Gemini Helium · KI kann sich irren').waitFor();
  await eventually(() => fake.calls.includes('delete 1'), 'deleted at Google');
  assert.deepEqual(fake.calls, ['models', `ask ${HELIUM}`, 'look 1', 'delete 1']);
  assert.ok(fake.prompts[0].includes('Kniebeuge'));
  await app.reload();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await shown(app);
  assert.equal(fake.calls.length, 4);

  await app.click('Neu erstellen', card(app));
  await until(app, () => fake.calls.includes('delete 2'), 'a second answer');
  await shown(app);
  assert.deepEqual(fake.posts(), [HELIUM, HELIUM]);

  await app.tab('Einstellungen');
  const backup = await app.shareFile('Sicherung erstellen');
  assert.equal(JSON.parse(backup.text).sessions[0].ai.next, POINTS.next);
  for (const file of [backup, await app.shareFile('Für KI teilen'), await app.shareFile('CSV exportieren')]) {
    assert.ok(!file.text.includes(KEY), file.name);
  }
});

appTest('the answer is fetched after the app was closed, without asking again', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  const release = fake.hold();
  await train(app);
  await card(app).getByText(WORKING).waitFor();
  assert.equal(await card(app).getAttribute('aria-busy'), 'true');
  await eventually(() => fake.calls.includes(`ask ${HELIUM}`), 'asked');
  await app.tab('Einstellungen');
  const backup = await app.shareFile('Sicherung erstellen');
  assert.doesNotMatch(backup.text, /aiJobs|v1_1|gemini-helium/, 'what is under way is in no file');
  assert.equal(Object.values((await stored(app)).jobs)[0].requests[0].id, 'v1_1');
  await app.reload();
  release();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await shown(app);
  assert.deepEqual(fake.posts(), [HELIUM]);
  assert.deepEqual((await stored(app)).jobs, {});
});

appTest('an overloaded Helium leaves it to Hydrogen', async (app) => {
  const fake = await google(app, { plan: (n, asked) => (asked === HELIUM ? { failed: 'UNAVAILABLE' } : null) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await shown(app);
  await card(app).getByText('Gemini 4 Hydrogen · KI kann sich irren').waitFor();
  assert.deepEqual(fake.posts(), [HELIUM, HYDROGEN]);
});

appTest('after 3 minutes Hydrogen is asked as well, and the loser is taken off Google', { clock: 'install' }, async (app) => {
  const fake = await google(app, { plan: (n, asked) => (asked === HELIUM ? { pending: true } : null) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await card(app).getByText(WORKING).waitFor();
  await app.page.clock.fastForward(170000);
  await look(app);
  await app.page.waitForTimeout(200);
  assert.deepEqual(fake.posts(), [HELIUM], 'not yet');
  await app.page.clock.fastForward(20000);
  await shown(app);
  await card(app).getByText('Gemini 4 Hydrogen · KI kann sich irren').waitFor();
  assert.deepEqual(fake.posts(), [HELIUM, HYDROGEN]);
  await eventually(() => fake.calls.includes('delete 1') && fake.calls.includes('delete 2'), 'both deleted');
  assert.ok(fake.calls.includes('cancel 1'), 'the running one is cancelled');
  assert.ok(!fake.calls.includes('cancel 2'));
});

appTest('a model that takes no background request is asked and waited for', async (app) => {
  const fake = await google(app, { plan: () => ({ status: 400 }) });
  await app.seed();
  await turnOn(app);
  const release = fake.hold();
  await train(app);
  await card(app).getByText('Gemini Helium arbeitet daran. Das kann ein paar Minuten dauern. Lass die App solange offen.').waitFor();
  release();
  await shown(app);
  assert.deepEqual(fake.calls, ['models', `ask ${HELIUM}`, `generate ${HELIUM}`]);
  expectRefusals(app);
});

appTest('the quota of both used up is said, and nothing more is asked', async (app) => {
  const fake = await google(app, { plan: () => ({ failed: 'RESOURCE_EXHAUSTED' }) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await appears(app, card(app).getByText('Das kostenlose Kontingent ist gerade aufgebraucht.'), 'quota');
  await app.button('Erneut versuchen', card(app)).waitFor();
  await look(app);
  await app.reload();
  await app.page.waitForTimeout(300);
  assert.deepEqual(fake.posts(), [HELIUM, HYDROGEN]);
});

appTest('three requests per model at most, twice more by itself, counted across restarts', { clock: 'install' }, async (app) => {
  const fake = await google(app, { plan: () => ({ failed: 'UNAVAILABLE' }) });
  const count = (asked) => fake.posts().filter((m) => m === asked).length;
  const both = async (n) => {
    await until(app, () => count(HELIUM) === n && count(HYDROGEN) === n, `${n} requests each`);
    await app.page.waitForTimeout(300); // the failure of the last one is noted
    await look(app);
    await app.page.waitForTimeout(300);
  };
  await app.seed();
  await turnOn(app);
  await train(app);
  await both(1);
  await card(app).getByText('Google ist gerade überlastet. Die App fragt gleich noch einmal.').waitFor();
  await app.reload();
  await app.page.clock.fastForward(61000);
  await both(2);
  await app.reload();
  await app.page.clock.fastForward(100000);
  await app.page.waitForTimeout(200);
  assert.equal(count(HELIUM), 2, 'not before 3 minutes are over');
  await app.page.clock.fastForward(90000);
  await both(3);
  const failed = async () => Object.values((await stored(app)).failed)[0];
  await until(app, async () => !Object.keys((await stored(app)).jobs).length, 'given up');
  assert.equal((await failed()).again, 0);
  // By itself: not within 30 minutes, then twice.
  await app.page.clock.fastForward(20 * 60000);
  await app.reload();
  await app.page.waitForTimeout(300);
  assert.equal(count(HELIUM), 3);
  for (const again of [1, 2]) {
    await app.page.clock.fastForward(31 * 60000);
    await app.reload();
    await both(3 * again + 1);
    await app.page.clock.fastForward(61000);
    await both(3 * again + 2);
    await app.page.clock.fastForward(181000);
    await both(3 * again + 3);
    await until(app, async () => !Object.keys((await stored(app)).jobs).length, 'given up');
    assert.equal((await failed()).again, again);
  }
  await app.page.clock.fastForward(31 * 60000);
  await app.reload();
  await app.page.waitForTimeout(300);
  assert.deepEqual([count(HELIUM), count(HYDROGEN)], [9, 9]);
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await app.button('KI-Zusammenfassung erstellen').click();
  await until(app, () => count(HELIUM) === 10, 'a tap asks');
});

appTest('without a connection it waits and goes on once back', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  fake.down = true;
  await train(app);
  await card(app).getByText('Keine Verbindung zu Google. Es geht weiter, sobald sie wieder da ist.').waitFor();
  assert.deepEqual(Object.values((await stored(app)).jobs)[0].requests, [], 'what never left does not count');
  fake.down = false;
  await shown(app);
  assert.deepEqual(fake.posts(), [HELIUM]);
  expectRefusals(app);
});

const requests = async (app) => Object.values((await stored(app)).jobs)[0]?.requests ?? [];

appTest('a lost reply counts; on a page that stayed, the model is waited for from then on, also after a restart',
  { clock: 'install' }, async (app) => {
    const fake = await google(app, { plan: (n) => (n === 0 ? { lose: true } : { failed: 'safety' }) });
    await app.seed();
    await turnOn(app);
    await train(app);
    await eventually(() => fake.posts().length === 2, 'the stand-in');
    await app.page.waitForTimeout(300);
    await look(app);
    await card(app).getByText('Keine Antwort von Google. Die App fragt gleich noch einmal.').waitFor();
    assert.deepEqual(fake.posts(), [HELIUM, HYDROGEN], 'not again for free');
    assert.equal((await requests(app))[0].next, 'wait');
    await app.reload();
    await app.page.clock.fastForward(61000);
    await app.tab('Verlauf');
    await app.trainings().first().click();
    await shown(app);
    assert.deepEqual(fake.posts(), [HELIUM, HYDROGEN]);
    assert.equal(fake.calls.filter((c) => c === `generate ${HELIUM}`).length, 1);
    expectRefusals(app);
  });

appTest('a reply lost while the page was away is asked for once more at once, without the stand-in', async (app) => {
  const fake = await google(app, { plan: (n) => (n === 0 ? { lose: true, before: () => hide(app) } : null) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await eventually(() => fake.calls.filter((c) => c === 'models').length === 2, 'is there a connection');
  await app.page.waitForTimeout(200);
  assert.deepEqual(fake.posts(), [HELIUM], 'not while away');
  await appear(app);
  await shown(app);
  assert.deepEqual(fake.posts(), [HELIUM, HELIUM]);
  expectRefusals(app);
});

appTest('closed before Google replied: asked once more at once; the first one counts', async (app) => {
  const fake = await google(app, { plan: (n) => (n === 0 ? { silent: true } : { pending: true }) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await eventually(() => fake.posts().length === 1, 'asked');
  await app.reload();
  await eventually(() => fake.posts().length === 2, 'asked again');
  await app.page.waitForTimeout(300);
  assert.deepEqual(fake.posts(), [HELIUM, HELIUM]);
  assert.deepEqual((await requests(app)).map((r) => r.next ?? r.id), ['again', 'v1_2']);
});

appTest('a reply without an id: the model is waited for at once', async (app) => {
  const fake = await google(app, { plan: () => ({ noId: true }) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await shown(app);
  assert.deepEqual(fake.calls, ['models', `ask ${HELIUM}`, `generate ${HELIUM}`]);
});

appTest('„Versucht“ says why it was without background, with Google’s status', async (app) => {
  const fake = await google(app, { plan: (n, asked) => (asked === HELIUM ? { status: 400 } : { status: 503 }) });
  fake.generateStatus = 503;
  await app.seed({ sessions: [old(2)] });
  await turnOn(app);
  await app.tab('Einstellungen');
  await testButton(app).click();
  await eventually(() => fake.posts().length === 2, 'both asked');
  await app.page.waitForTimeout(300);
  await look(app);
  await app.page.waitForTimeout(300);
  const failed = (await requests(app)).map((r) => r.result).sort();
  assert.deepEqual(failed, ['ohne Hintergrund (400), überlastet (503)', 'überlastet (503)']);
  expectRefusals(app);
});

appTest('looks of one job never overlap', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  let open;
  fake.gate = new Promise((done) => { open = done; });
  await train(app);
  await eventually(() => fake.calls.includes(`ask ${HELIUM}`), 'asked');
  await app.page.waitForTimeout(100);
  await look(app);
  await eventually(() => fake.asking === 1, 'looking');
  for (let i = 0; i < 5; i += 1) await look(app);
  await app.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await app.page.waitForTimeout(200);
  open();
  await shown(app);
  assert.equal(fake.most, 1);
  assert.deepEqual(fake.posts(), [HELIUM]);
});

// Waiting for an answer to a training just finished.
async function waiting(app) {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  fake.hold();
  await train(app);
  await eventually(() => fake.calls.includes(`ask ${HELIUM}`), 'asked');
  await app.page.waitForTimeout(100);
  return fake;
}
const takenOff = async (fake) => {
  await eventually(() => fake.calls.includes('delete 1'), 'deleted at Google');
  assert.ok(fake.calls.includes('cancel 1'));
};

appTest('a training deleted while its summary is awaited does not come back', async (app) => {
  const fake = await waiting(app);
  await app.click('Training löschen');
  await app.answer('Löschen');
  await takenOff(fake);
  fake.held = false;
  await look(app);
  await app.reload();
  await app.tab('Verlauf');
  await app.page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
  assert.deepEqual(fake.posts(), [HELIUM]);
});

appTest('switching off while waiting takes the request off Google and asks nothing more', async (app) => {
  const fake = await waiting(app);
  await app.tab('Einstellungen');
  await toggle(app).click();
  await takenOff(fake);
  const made = fake.calls.length;
  fake.held = false;
  await look(app);
  await app.reload();
  await app.page.waitForTimeout(300);
  assert.equal(fake.calls.length, made);
  assert.deepEqual((await stored(app)).jobs, {});
});

appTest('another key drops what was asked with the old one', async (app) => {
  const fake = await waiting(app);
  fake.keys.push('new-key');
  await app.tab('Einstellungen');
  await app.field('Schlüssel').fill('new-key');
  await takenOff(fake);
  assert.ok(fake.used.every((key) => key === KEY), 'taken off with the key it was made with');
});

appTest('restoring a backup keeps the key of this device and drops what was under way', async (app) => {
  const fake = await waiting(app);
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile({ sessions: [old(9)], ai: { on: false, key: 'other-key' } }));
  await app.answer('Überschreiben');
  await app.page.getByRole('status').filter({ hasText: 'wiederhergestellt' }).waitFor();
  await takenOff(fake);
  await app.reload();
  await app.tab('Einstellungen');
  assert.ok(await toggle(app).isChecked());
  assert.equal(await app.field('Schlüssel').inputValue(), KEY);
});

appTest('automatically nothing is tried again after a wrong key; older trainings offer a button', async (app) => {
  const fake = await google(app);
  await app.seed({ sessions: [old(9)] });
  await turnOn(app, 'wrong-key');
  await train(app);
  await card(app).getByText('Google lehnt den Schlüssel ab.').waitFor();
  const made = fake.calls.length;
  await look(app);
  await app.page.waitForTimeout(200);
  assert.equal(fake.calls.length, made);
  await app.tab('Verlauf');
  await app.tab('Verlauf');
  await app.trainings().last().click();
  await app.button('KI-Zusammenfassung erstellen').waitFor();
  expectRefusals(app);
});

onBoth('the test uses the newest training with a done set, keeps the points there and leads to it', async (app) => {
  const fake = await google(app);
  await app.seed({ sessions: [old(9), old(2)] });
  await turnOn(app);
  await app.tab('Einstellungen');
  const release = fake.hold();
  await testButton(app).click();
  const busy = app.button('Wird getestet …');
  await busy.waitFor();
  assert.ok(await busy.isDisabled());
  assert.equal(await busy.getAttribute('aria-busy'), 'true');
  await result(app).getByText(WORKING).waitFor();
  await app.tab('Verlauf'); // leaving does not cancel
  await app.tab('Einstellungen');
  release();
  await appears(app, app.page.getByText('Funktioniert mit Gemini Helium. Zusammenfassung für „Ganzkörper (kurz)“ vom 18.03.2026:'), 'done');
  for (const text of Object.values(POINTS)) await app.main().getByText(text).waitFor();
  assert.deepEqual(fake.posts(), [HELIUM], 'one request');
  await app.click('Training ansehen');
  await shown(app);
  await app.back();
  await app.page.getByText(POINTS.next).waitFor();
  await app.reload();
  await app.tab('Einstellungen');
  assert.equal(await app.page.getByText(POINTS.next).count(), 0, 'the result is of one run of the app');
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await shown(app);
});

appTest('a failed test says what was tried, in the size of the error', async (app) => {
  await google(app, {
    plan: (n, asked) => (asked === HELIUM ? { failed: 'RESOURCE_EXHAUSTED' } : { failed: 'safety' }),
  });
  await app.seed({ sessions: [old(2)] });
  await turnOn(app);
  await app.tab('Einstellungen');
  await testButton(app).click();
  await appears(app, result(app).getByText('Das kostenlose Kontingent ist gerade aufgebraucht.'), 'failed');
  const tried = result(app).getByText(/^Versucht:/);
  assert.equal(await tried.textContent(),
    'Versucht: Gemini Helium: Tageskontingent aufgebraucht (resource_exhausted) · '
    + 'Gemini 4 Hydrogen: Antwort unbrauchbar (safety)');
  const size = (locator) => locator.evaluate((el) => getComputedStyle(el).fontSize);
  assert.equal(await size(tried), await size(result(app).locator('.field-error')));
});

appTest('a wrong key is said so, the right one then works without any training', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app, 'wrong-key');
  await app.tab('Einstellungen');
  await testButton(app).click();
  await app.page.getByText('Google lehnt den Schlüssel ab. Prüfe ihn in den Einstellungen.').waitFor();
  assert.ok(await testButton(app).isEnabled());
  await app.field('Schlüssel').fill(KEY);
  assert.equal(await app.page.getByText('Google lehnt den Schlüssel ab.').count(), 0, 'another key clears the result');
  await testButton(app).click(); // one tap, the field still has the focus
  await appears(app, app.page.getByText('Funktioniert mit Gemini Helium.'), 'works');
  await app.page.getByText('Nach deinem ersten Training erscheinen hier die drei Punkte.').waitFor();
  assert.equal(await app.button('Training ansehen').count(), 0);
  await toggle(app).click();
  await toggle(app).click();
  assert.equal(await app.page.getByText('Funktioniert mit').count(), 0);
  assert.ok(fake.prompts.every((p) => !p.includes('Kniebeuge')));
  expectRefusals(app);
});

appTest('switched off not one request is made, a stored summary stays without buttons', async (app) => {
  const fake = await google(app);
  const ai = { ...POINTS, model: 'Gemini Test' };
  await app.seed({ sessions: [old(9, { ai })] });
  await turnOn(app);
  await app.tab('Einstellungen');
  await toggle(app).click();
  assert.equal(await app.field('Schlüssel').count(), 0);
  await app.tab('Training');
  await train(app);
  await look(app);
  assert.equal(await card(app).count(), 0);
  await app.reload();
  await app.tab('Verlauf');
  await app.trainings().last().click();
  await shown(app);
  assert.equal(await card(app).getByRole('button').count(), 0);
  assert.equal(fake.calls.length, 0);
  await app.tab('Einstellungen');
  await toggle(app).click();
  assert.equal(await app.field('Schlüssel').inputValue(), KEY, 'the key was kept');
});

appTest('typing in a field goes on when the answer arrives', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  const release = fake.hold();
  await train(app);
  const field = app.field('Körpergewicht an diesem Tag (kg)');
  await field.click();
  await field.pressSequentially('82,');
  const top = (await field.boundingBox()).y;
  release();
  await shown(app);
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  assert.equal(await field.inputValue(), '82,');
  assert.ok(Math.abs((await field.boundingBox()).y - top) < 2, 'the field stays in place');
  await field.press('5');
  await app.reload();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  assert.equal(await field.inputValue(), '82,5');
  await shown(app);
});

// ---------- The advised change of the plan ----------

const REST = { kind: 'rest', exercise: 1, value: 180 }; // the squat of the demo plan rests 150 s
const LINE = 'Kniebeuge: Pause 2:30 → 3:00 min · in allen Routinen';

/** Three trainings, the newest one summarised with an advised change. */
async function advised(app, change, sessions = [old(9), old(5), old(2)]) {
  const fake = await google(app);
  fake.points = { ...POINTS, change };
  await app.seed({ sessions });
  await turnOn(app);
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await app.click('KI-Zusammenfassung erstellen');
  await shown(app);
  return fake;
}

const change = (app) => app.button(/^Im Plan ändern/, card(app));
// A tab comes back where it was left, so its heading says nothing about the arrival.
const nav = (app, name) => app.click(new RegExp(`^${name}`), app.page.getByRole('navigation', { name: 'Bereiche' }));

/** The rest of the squat as the editor shows it; comes back to the training. */
async function rest(app) {
  await app.tab('Einstellungen');
  await app.click(/^Plan bearbeiten/);
  await app.button(/^Ganzkörper \(lang\)/).click();
  await app.button(/^Kniebeuge \d/).click();
  const value = await app.field('Pause (Sekunden)').inputValue();
  await nav(app, 'Einstellungen'); // the open tab again: back to the list
  await app.heading('Einstellungen').waitFor();
  await nav(app, 'Verlauf');
  return value;
}

onBoth('one tap changes the plan, which can be taken back; the card says when it holds', async (app) => {
  await advised(app, REST);
  await card(app).getByText(LINE).waitFor();
  assert.equal(await change(app).getAttribute('aria-label'), `Im Plan ändern: ${LINE}`);
  await change(app).click();
  await card(app).getByText('Steht so im Plan').waitFor();
  await card(app).getByText(LINE).waitFor();
  const toast = app.page.getByRole('status').filter({ hasText: 'Plan geändert' });
  await toast.waitFor();
  await app.click('Rückgängig', toast);
  await change(app).waitFor();
  assert.equal(await rest(app), '150');
  await change(app).click();
  await app.settle();
  assert.equal(await rest(app), '180');
  await app.tab('Einstellungen');
  await toggle(app).click(); // the stored advice works without the AI
  await app.reload();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await card(app).getByText('Steht so im Plan').waitFor();
  assert.equal(await change(app).count(), 0);
});

appTest('an impossible change leaves the three points without a button', async (app) => {
  await advised(app, { kind: 'sets', exercise: 1, value: 9 });
  assert.equal(await change(app).count(), 0);
  assert.equal(await card(app).getByText(/Kniebeuge:/).count(), 0);
});

appTest('no change of the plan while a workout runs', async (app) => {
  await advised(app, REST);
  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  await nav(app, 'Verlauf');
  await card(app).getByText('Während eines Trainings kann der Plan nicht geändert werden.').waitFor();
  assert.ok(await change(app).isDisabled());
});

appTest('an exercise trained again takes its advice away', async (app) => {
  await advised(app, REST);
  await change(app).waitFor();
  await app.tab('Training');
  await train(app);
  await app.tab('Verlauf');
  await app.tab('Verlauf');
  await app.trainings().nth(1).click();
  await shown(app);
  assert.equal(await change(app).count(), 0);
  assert.equal(await card(app).getByText(LINE).count(), 0);
});

// ---------- Sent with the last tick ----------

/** A routine of one exercise with three work sets, running, with the AI on. */
async function solo(app, options) {
  const fake = await google(app, options);
  const plan = demoPlan();
  plan.routines = [{ id: 'solo', name: 'Solo', blocks: [{ slots: [{ exerciseId: 'demo-kniebeuge', alternatives: [] }] }] }];
  Object.assign(plan.exercises.find((e) => e.id === 'demo-kniebeuge'), { warmup: 0, sets: 3 });
  await app.seed({ plan });
  await turnOn(app);
  await app.start('Solo');
  return fake;
}
// The page ignores a tap right after the question for a RIR appears or goes.
const pause = () => new Promise((done) => { setTimeout(done, 450); });
const tick = async (app, n) => {
  await pause();
  await app.check('Kniebeuge', `Satz ${n}`);
};
const untick = async (app, n) => {
  await pause();
  await app.show('Kniebeuge');
  await app.click(`Satz ${n} wieder öffnen`, app.exercise('Kniebeuge'));
};
const all = async (app) => {
  for (const n of [1, 2, 3]) await tick(app, n);
};
const finish = async (app, ask = false) => {
  await pause();
  await app.click('Beenden');
  if (ask) await app.answer('Beenden');
  await app.heading('Solo').waitFor();
};
const visibility = (app, state) => app.page.evaluate((value) => {
  Object.defineProperty(document, 'visibilityState', { get: () => value, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
const hide = (app) => visibility(app, 'hidden');
const appear = (app) => visibility(app, 'visible');
const asked = (fake) => fake.posts().length;
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

appTest('the last tick asks, ten seconds later; its answer is there right after „Beenden“', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  await all(app);
  await app.page.clock.fastForward(8000);
  await sleep(300);
  assert.equal(asked(fake), 0, 'not yet');
  await app.page.clock.fastForward(3000);
  await eventually(() => asked(fake) === 1, 'sent');
  await until(app, () => fake.calls.includes('delete 1'), 'answered');
  assert.equal(await card(app).count(), 0, 'nothing of it shows in the running workout');
  await finish(app);
  for (const text of Object.values(POINTS)) await card(app).getByText(text).waitFor();
  await look(app);
  assert.equal(asked(fake), 1);
  assert.deepEqual((await stored(app)).jobs, {});
});

appTest('the answered RIR sends at once', async (app) => {
  const fake = await solo(app);
  for (const n of [1, 2]) {
    await pause();
    await app.show('Kniebeuge');
    await app.set('Kniebeuge', `Satz ${n}`).click();
    await app.exercise('Kniebeuge').getByRole('button', { name: 'RIR 1', exact: true }).click();
    await app.check('Kniebeuge', `Satz ${n}`);
  }
  await tick(app, 3);
  const question = app.page.getByRole('group', { name: /^RIR für / });
  await question.waitFor();
  await sleep(300);
  assert.equal(asked(fake), 0);
  await pause();
  await question.getByRole('button', { name: 'RIR 0', exact: true }).click();
  await eventually(() => asked(fake) === 1, 'sent');
  await finish(app);
  await shown(app);
  assert.equal(asked(fake), 1, 'the text is the same');
});

appTest('a locked phone sends at once; finished while Google works, the job goes to the training', async (app) => {
  const fake = await solo(app);
  const release = fake.hold();
  await all(app);
  await hide(app);
  await eventually(() => asked(fake) === 1, 'sent');
  await app.reload();
  await app.tab('Training');
  await finish(app);
  await card(app).getByText(WORKING).waitFor();
  release();
  await shown(app);
  assert.equal(asked(fake), 1);
});

appTest('a tick taken back before it is sent sends nothing', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  await all(app);
  await untick(app, 3);
  await app.page.clock.fastForward(20000);
  await hide(app);
  await sleep(300);
  assert.equal(asked(fake), 0);
});

appTest('changed after sending, the old request is dropped and one new one made', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  fake.hold();
  await all(app);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 1, 'sent');
  await sleep(200);
  await untick(app, 3);
  await tick(app, 3);
  await untick(app, 3);
  await app.page.clock.fastForward(20000);
  await sleep(300);
  assert.equal(asked(fake), 1, 'changes in between ask nothing');
  fake.held = false;
  await finish(app, true);
  await shown(app);
  assert.equal(asked(fake), 2);
  assert.ok(fake.calls.includes('delete 1'));
  assert.notEqual(fake.prompts[0], fake.prompts[1]);
});

appTest('a discarded workout takes its request off Google; switched off nothing is sent', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  fake.hold();
  await all(app);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 1, 'sent');
  await sleep(200);
  for (const n of [3, 2, 1]) await untick(app, n);
  await pause();
  await app.click('Beenden');
  await app.answer('Verwerfen');
  await takenOff(fake);
  assert.deepEqual((await stored(app)).jobs, {});
  await app.tab('Einstellungen');
  await toggle(app).click();
  await app.tab('Training');
  const made = fake.calls.length;
  await app.start('Solo');
  await all(app);
  await app.page.clock.fastForward(20000);
  await hide(app);
  await sleep(300);
  assert.equal(fake.calls.length, made);
});

/** The two first sets with a RIR, so that the last tick is followed by the question for it. */
async function untilQuestion(app) {
  for (const n of [1, 2]) {
    await pause();
    await app.show('Kniebeuge');
    await app.set('Kniebeuge', `Satz ${n}`).click();
    await app.exercise('Kniebeuge').getByRole('button', { name: 'RIR 1', exact: true }).click();
    await app.check('Kniebeuge', `Satz ${n}`);
  }
  await tick(app, 3);
  const question = app.page.getByRole('group', { name: /^RIR für / });
  await question.waitFor();
  return question;
}

appTest('the open question for the RIR holds the request back, for a minute at most', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  const question = await untilQuestion(app);
  await app.page.clock.fastForward(30000);
  await sleep(300);
  assert.equal(asked(fake), 0);
  await question.getByRole('button', { name: 'RIR 0', exact: true }).click();
  await eventually(() => asked(fake) === 1, 'sent with the answer');
  await finish(app);
  await shown(app);
  assert.equal(asked(fake), 1);
});

appTest('a question left open is given up on after a minute', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  await untilQuestion(app);
  await app.page.clock.fastForward(50000);
  await sleep(300);
  assert.equal(asked(fake), 0);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 1, 'sent');
});

appTest('only the first request of an early job is kept alive', async (app) => {
  const fake = await solo(app, { plan: (n) => (n === 0 ? { failed: 'UNAVAILABLE' } : null) });
  await app.page.evaluate(() => {
    const real = window.fetch;
    window.kept = [];
    window.fetch = (url, init) => {
      if (init.method === 'POST' && url.endsWith('/interactions')) window.kept.push(!!init.keepalive);
      return real(url, init);
    };
  });
  await all(app);
  await hide(app);
  await eventually(() => asked(fake) === 1, 'sent');
  await appear(app);
  await until(app, () => asked(fake) === 2, 'the stand-in');
  assert.deepEqual(await app.page.evaluate(() => window.kept), [true, false]);
});

appTest('an answer that is waited for while another is looked at ends the early job', { clock: 'install' }, async (app) => {
  const fake = await solo(app, { plan: (n) => (n === 0 ? { status: 400 } : { pending: true }) });
  fake.generateStatus = 503; // overloaded at first: the stand-in is asked, and the model again after a minute
  await all(app);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 2, 'the stand-in');
  await sleep(300);
  delete fake.generateStatus;
  const release = fake.hold();
  await app.page.clock.fastForward(61000);
  await eventually(() => fake.calls.filter((c) => c === `generate ${HELIUM}`).length === 2, 'waited for');
  await sleep(200);
  let open;
  fake.gate = new Promise((done) => { open = done; });
  await look(app);
  await eventually(() => fake.asking === 1, 'looking');
  release();
  await sleep(500);
  open();
  await look(app);
  await sleep(500);
  assert.equal(asked(fake), 2, 'nothing is asked anew');
  await finish(app);
  await shown(app);
  assert.equal(asked(fake), 2);
  expectRefusals(app);
});

// NOW moved by hours.
const hours = (n) => new Date(Date.parse(daysAgo(0)) + n * 3600000);

appTest('a duration corrected by hand never leads to a request', async (app) => {
  const fake = await google(app);
  await turnOn(app);
  // Begun 30 hours ago; with 20 hours it would have ended 10 hours ago.
  const date = hours(-30).toISOString();
  await app.seed({ sessions: [training({ id: 'long', date, done: { 'demo-kniebeuge': [[30, 8, 1]] } })] });
  await app.tab('Verlauf');
  await app.trainings().first().click();
  const field = app.field('Dauer des Trainings (Minuten)');
  await field.fill('1200');
  await field.blur();
  await app.reload(); // the start of the app is when it asks by itself
  await look(app);
  await app.page.waitForTimeout(500);
  assert.deepEqual(fake.calls, []);
});

appTest('a training finished after a forgotten evening is asked for once', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  await app.page.clock.setFixedTime(hours(-20));
  await app.start('Ganzkörper (kurz)');
  await app.page.clock.setFixedTime(hours(-19));
  await app.check('Kniebeuge', 'Satz 1');
  await app.page.clock.setFixedTime(hours(0));
  await app.click('Beenden');
  await app.click(/^Nach dem letzten Satz/, app.page.getByRole('dialog', { name: 'Wann warst du fertig?' }));
  await app.button('Training löschen').waitFor();
  await shown(app);
  await app.reload();
  await look(app);
  await app.page.waitForTimeout(500);
  assert.deepEqual(fake.posts(), [HELIUM]);
});

// ---------- A key that works folds away ----------

const aiKept = (app) => app.page.evaluate(() => new Promise((done) => {
  const open = indexedDB.open('workout-tracker');
  open.onsuccess = () => {
    const get = open.result.transaction('kv').objectStore('kv').get('ai');
    get.onsuccess = () => { open.result.close(); done(get.result ?? null); };
  };
}));
const foldRow = (app) => app.button(/^Schlüssel und Hinweise/);
const isOpen = async (app) => (await foldRow(app).getAttribute('aria-expanded')) === 'true';
const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const SHORT = 'Fasst jedes Training in drei Punkten zusammen.';
const REFUSED = 'Google lehnt den Schlüssel ab. Prüfe ihn in den Einstellungen.';

async function folded(app) {
  await foldRow(app).and(app.page.locator('[aria-expanded="false"]')).waitFor();
  assert.equal(await app.field('Schlüssel').count(), 0);
  assert.equal(await testButton(app).count(), 0);
  assert.equal(await app.button('Anleitung zum Schlüssel').count(), 0);
  assert.equal(await app.page.getByText('Danach löscht die App sie dort.').count(), 0);
  await app.page.getByText(SHORT).waitFor();
}

// As if Google had already answered with this key.
async function knownKey(app) {
  await app.settle();
  await app.page.evaluate((key) => new Promise((done) => {
    const open = indexedDB.open('workout-tracker');
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ on: true, key, tested: true }, 'ai');
      tx.oncomplete = () => { open.result.close(); done(); };
    };
  }), KEY);
  await app.reload();
}

onBoth('a tested key folds away with the result below, stays so after a restart; another key opens it', async (app) => {
  await google(app);
  await app.seed({ sessions: [old(2)] });
  await turnOn(app);
  await app.tab('Einstellungen');
  // Not tested: open, no row.
  assert.equal(await foldRow(app).count(), 0);
  assert.equal((await aiKept(app)).tested, false);

  await testButton(app).click();
  await appears(app, app.page.getByText('✓ Gerade geprüft, der Schlüssel geht'), 'tested');
  await folded(app);
  assert.ok(await focused(foldRow(app)), 'the focus is on the row');
  await app.page.getByText(POINTS.next).waitFor();
  await app.button('Training ansehen').waitFor();
  assert.equal((await aiKept(app)).tested, true);
  await app.page.getByText('Schlüssel funktioniert', { exact: true }).waitFor({ timeout: 12000 });
  await app.tab('Verlauf');
  await app.tab('Einstellungen');
  await app.page.getByText(POINTS.next).waitFor();

  await app.reload();
  await app.tab('Einstellungen');
  await folded(app);
  await foldRow(app).click();
  assert.ok(await isOpen(app));
  assert.equal(await app.field('Schlüssel').inputValue(), KEY);
  await app.page.getByText('Danach löscht die App sie dort.').waitFor();
  await app.tab('Training');
  await app.tab('Einstellungen');
  assert.ok(await isOpen(app), 'stays as it was left');
  await foldRow(app).click();
  await folded(app);

  await foldRow(app).click();
  await app.field('Schlüssel').fill('another-key');
  assert.ok(await isOpen(app));
  assert.ok(await foldRow(app).isDisabled());
  assert.equal(await app.page.getByText('Schlüssel funktioniert', { exact: true }).count(), 0);
  await app.settle();
  assert.equal((await aiKept(app)).tested, false);
  await app.field('Schlüssel').fill('');
  assert.ok(await foldRow(app).isDisabled());
  await app.reload();
  await app.tab('Einstellungen');
  assert.equal(await foldRow(app).count(), 0);
});

onBoth('the result of the test goes once the part is opened and folded again', async (app) => {
  await google(app);
  await app.seed();
  await turnOn(app);
  await app.tab('Einstellungen');
  await testButton(app).click();
  await appears(app, app.page.getByText('Funktioniert mit Gemini Helium.'), 'works');
  await folded(app);
  await foldRow(app).click();
  await app.page.getByText('Funktioniert mit Gemini Helium.').waitFor();
  await foldRow(app).click();
  await folded(app);
  assert.equal(await app.page.getByText('Funktioniert mit').count(), 0);
});

onBoth('the answer that shows the key to work is kept, and folds the part', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  await train(app);
  await shown(app);
  await eventually(() => fake.calls.includes('delete 1'), 'deleted at Google');
  // Nothing was dropped or asked again by remembering that the key works.
  assert.deepEqual(fake.calls, ['models', `ask ${HELIUM}`, 'look 1', 'delete 1']);
  await app.settle();
  assert.equal((await aiKept(app)).tested, true);
  await app.tab('Einstellungen');
  await folded(app);
  await app.reload();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await shown(app);
});

onBoth('an answer arriving while one types leaves the field where it is', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  const release = fake.hold();
  await train(app);
  await app.tab('Einstellungen');
  const field = app.field('Schlüssel');
  await field.scrollIntoViewIfNeeded();
  await field.focus();
  const top = (await field.boundingBox()).y;
  release();
  await appears(app, foldRow(app), 'the row');
  assert.ok(await isOpen(app), 'nothing folds away');
  assert.ok(await focused(field));
  assert.equal(await field.inputValue(), KEY);
  assert.ok(Math.abs((await field.boundingBox()).y - top) < 2, 'the field stays in place');
  await nav(app, 'Verlauf'); // still on the training it left
  await shown(app);
});

appTest('a refused key opens the part again and the training says why', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  await knownKey(app);
  await app.tab('Einstellungen');
  await folded(app);
  fake.keys = [];
  await app.tab('Training');
  await train(app);
  await card(app).getByText(REFUSED).waitFor();
  await app.tab('Einstellungen');
  await app.field('Schlüssel').waitFor();
  assert.equal(await foldRow(app).count(), 0);
  await app.settle();
  assert.equal((await aiKept(app)).tested, false);
  expectRefusals(app);
});

appTest('a used-up quota or an overloaded Google leaves the key tested; the failed test keeps the part open', async (app) => {
  await google(app, { plan: () => ({ failed: 'RESOURCE_EXHAUSTED' }) });
  await app.seed({ sessions: [old(2)] });
  await turnOn(app);
  await knownKey(app);
  await app.tab('Einstellungen');
  await folded(app);
  await foldRow(app).click();
  await testButton(app).click();
  await appears(app, result(app).getByText('Das kostenlose Kontingent ist gerade aufgebraucht.'), 'failed');
  assert.ok(await isOpen(app));
  await app.field('Schlüssel').waitFor();
  assert.equal((await aiKept(app)).tested, true);
  await foldRow(app).click();
  await folded(app);
});

appTest('the mark stays out of the backup, outlasts a restore and leaves with no other data', async (app) => {
  await google(app);
  await app.seed({ sessions: [old(9)] });
  await turnOn(app);
  await knownKey(app);
  await app.tab('Einstellungen');
  const backup = await app.shareFile('Sicherung erstellen');
  assert.doesNotMatch(backup.text, /tested/);
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile({ sessions: [old(9)] }));
  await app.answer('Überschreiben');
  await app.page.getByRole('status').filter({ hasText: 'wiederhergestellt' }).waitFor();
  await folded(app);
  await app.click('Alle Trainings löschen');
  await app.answer('Weiter');
  await app.answer('Endgültig löschen');
  await folded(app);
  assert.equal((await aiKept(app)).tested, true);
});

appTest('folded and open, nothing is cut at 320 px with large text, dark and light', async (app) => {
  await app.seed();
  await turnOn(app);
  await knownKey(app);
  await app.page.setViewportSize({ width: 320, height: 568 });
  await app.tab('Einstellungen');
  const cut = () => app.page.evaluate(() => [...document.querySelectorAll('[data-key="data:ai"] *')]
    .filter((el) => el.clientWidth && !el.matches('input') && !el.closest('.test-result:empty')
      && (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > window.innerWidth + 1))
    .map((el) => `${el.tagName} ${el.className} ${el.textContent}`));
  for (const size of ['100%', '150%']) {
    await app.page.evaluate((value) => { document.documentElement.style.fontSize = value; }, size);
    for (const look of ['dark', 'light']) {
      await app.page.evaluate((value) => window.appearance.set('look', value), look);
      assert.deepEqual(await cut(), [], `${size} ${look} folded`);
      await foldRow(app).click();
      assert.deepEqual(await cut(), [], `${size} ${look} open`);
      await foldRow(app).click();
    }
  }
});
