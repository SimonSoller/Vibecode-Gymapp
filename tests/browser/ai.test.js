// The AI summary against a fake Google: the switch and the key, the card of a training, the test in the settings.
// The key is obviously fake and the answers are invented.
import assert from 'node:assert/strict';
import { appTest, backupFile, daysAgo, onBoth, training } from './helpers.js';

const GOOGLE = 'https://generativelanguage.googleapis.com/**';
const KEY = 'test-key';
const POINTS = { strong: 'Kniebeuge lief stark.', watch: 'Nichts Auffälliges.', next: 'Nimm 32,5 kg für 8 Wiederholungen.' };

const model = (id, displayName) => ({ name: `models/${id}`, displayName, supportedGenerationMethods: ['generateContent'] });
const MODELS = [model('gemini-9-flash', 'Gemini 9 Flash'), model('gemini-8-flash', 'Gemini 8 Flash'), model('gemini-9-pro', 'Gemini 9 Pro')];

/**
 * A fake Google on the app's context. `calls` are the requests made. `generate(n)` may answer the n-th request for
 * an answer with {status, body}; `down` cuts the connection; `hold()` keeps the answers back until released.
 */
async function google(app, { generate } = {}) {
  const fake = { calls: [], prompts: [], down: false, dropped: 0, keys: [KEY], points: POINTS, held: null, generate };
  fake.hold = () => {
    let release;
    fake.held = new Promise((done) => { release = done; });
    return () => { fake.held = null; release(); };
  };
  let count = 0;
  await app.context.route(GOOGLE, async (route) => {
    const request = route.request();
    if (fake.down) {
      fake.dropped += 1;
      return route.abort('internetdisconnected');
    }
    const url = new URL(request.url());
    const key = request.headers()['x-goog-api-key'];
    fake.calls.push(url.pathname.split('/').pop());
    assert.ok(!request.url().includes(key), 'no key in the address');
    const answer = (status, body) => route.fulfill({
      status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body),
    }).catch(() => {}); // the app may have given the request up
    if (!fake.keys.includes(key)) return answer(400, { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } });
    if (url.pathname.endsWith('/models')) return answer(200, { models: MODELS });
    fake.prompts.push(request.postDataJSON().contents[0].parts[0].text);
    const own = fake.generate?.(count++);
    await fake.held;
    if (own) return answer(own.status, own.body);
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

const shown = async (app, points = POINTS) => {
  for (const text of Object.values(points)) await card(app).getByText(text).waitFor();
};

const old = (days, extra) => ({
  ...training({ id: `k${days}`, date: daysAgo(days), bodyweight: 80, done: { 'demo-kniebeuge': [[30, 8, 1]] } }), ...extra,
});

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
  await card(app).getByText('Gemini 9 Flash · KI kann sich irren').waitFor();
  assert.deepEqual(fake.calls, ['models', 'gemini-9-flash:generateContent']);
  assert.ok(fake.prompts[0].includes('Kniebeuge'));
  await app.reload();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await shown(app);
  assert.equal(fake.calls.length, 2);

  await app.click('Neu erstellen', card(app));
  await app.page.waitForFunction(() => window.__test.writes === 0);
  await shown(app);
  assert.equal(fake.calls.length, 4);

  await app.tab('Einstellungen');
  const backup = await app.shareFile('Sicherung erstellen');
  assert.equal(JSON.parse(backup.text).sessions[0].ai.next, POINTS.next);
  for (const file of [backup, await app.shareFile('Für KI teilen'), await app.shareFile('CSV exportieren')]) {
    assert.ok(!file.text.includes(KEY), file.name);
  }
});

appTest('an overloaded Google is asked again, at once and at the next opening', async (app) => {
  const fake = await google(app, { generate: () => ({ status: 503, body: {} }) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await card(app).getByText('Google ist gerade überlastet.').waitFor();
  assert.equal(fake.calls.length, 5, 'the list, both models, both once more');
  assert.equal(await card(app).getByText(/Versucht:/).count(), 0, 'only in the settings');
  fake.generate = null;
  await app.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await shown(app);
  assert.equal(fake.calls.length, 7);
  expectRefusals(app);
});

appTest('the test says that it takes long, and what was tried if it fails', async (app) => {
  const fake = await google(app, {
    generate: (n) => [
      { status: 400, body: {} }, // with the thinking level
      { status: 200, body: { candidates: [{ finishReason: 'MAX_TOKENS', content: {} }] } },
      { status: 503, body: {} },
    ][n] ?? { status: 503, body: {} },
  });
  await app.seed({ sessions: [old(2)] });
  await turnOn(app);
  await app.tab('Einstellungen');
  const release = fake.hold();
  await testButton(app).click();
  const status = app.page.locator('.test-result');
  await status.getByText('Das kann bis zu zwei Minuten dauern.').waitFor();
  release();
  await status.getByText('Google ist gerade überlastet.').waitFor();
  assert.equal(await status.getByText(/^Versucht:/).textContent(), 'Versucht: Gemini 9 Flash: abgelehnt (400) · '
    + 'Gemini 9 Flash: Antwort unvollständig · Gemini 8 Flash: überlastet (503) · Gemini 8 Flash: überlastet (503)');
  assert.ok(!(await status.textContent()).includes(KEY));
  assert.equal(await status.getByText(/zwei Minuten/).count(), 0);
  expectRefusals(app);
});

appTest('a model without quota is passed over', async (app) => {
  const fake = await google(app, { generate: (n) => (n === 0 ? { status: 429, body: {} } : null) });
  await app.seed();
  await turnOn(app);
  await train(app);
  await card(app).getByText('Gemini 8 Flash · KI kann sich irren').waitFor();
  assert.deepEqual(fake.calls, ['models', 'gemini-9-flash:generateContent', 'gemini-8-flash:generateContent']);
  expectRefusals(app);
});

appTest('without a connection it says so and tries again once back', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  fake.down = true;
  await train(app);
  await card(app).getByText('Keine Verbindung zu Google.').waitFor();
  await app.button('Erneut versuchen', card(app)).waitFor();
  fake.down = false;
  await app.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await shown(app);
  expectRefusals(app);
});

appTest('automatic tries end after three, or at once when the quota is used up', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  fake.down = true;
  await train(app);
  const again = async () => {
    await app.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await app.page.waitForTimeout(200);
    await card(app).getByText('Keine Verbindung zu Google.').waitFor();
  };
  await card(app).getByText('Keine Verbindung zu Google.').waitFor();
  await again();
  await again();
  fake.down = false;
  await again();
  assert.deepEqual([fake.dropped, fake.calls.length], [3, 0], 'the three tries are used up');
  fake.generate = () => ({ status: 429, body: {} });
  await app.click('Erneut versuchen', card(app));
  await card(app).getByText('Das kostenlose Kontingent ist gerade aufgebraucht.').waitFor();
  const made = fake.calls.length;
  await app.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await app.reload(); // a new run of the app may try again, once
  await app.page.waitForTimeout(300);
  assert.equal(fake.calls.length, made * 2);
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
  await app.tab('Verlauf'); // leaving does not cancel
  await app.tab('Einstellungen');
  release();
  await app.page.getByText('Funktioniert mit Gemini 9 Flash. Zusammenfassung für „Ganzkörper (kurz)“ vom 18.03.2026:').waitFor();
  for (const text of Object.values(POINTS)) await app.main().getByText(text).waitFor();
  assert.equal(fake.calls.length, 2, 'one request');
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
  await app.page.getByText('Funktioniert mit Gemini 9 Flash.').waitFor();
  await app.page.getByText('Nach deinem ersten Training erscheinen hier die drei Punkte.').waitFor();
  assert.equal(await app.button('Training ansehen').count(), 0);
  await toggle(app).click();
  await toggle(app).click();
  assert.equal(await app.page.getByText('Funktioniert mit').count(), 0);
  assert.ok(fake.prompts.every((p) => !p.includes('Kniebeuge')));
  expectRefusals(app);
});

appTest('a wrong key after a training is not tried again by itself; older trainings offer a button', async (app) => {
  const fake = await google(app);
  await app.seed({ sessions: [old(9)] });
  await turnOn(app, 'wrong-key');
  await train(app);
  await card(app).getByText('Google lehnt den Schlüssel ab.').waitFor();
  const made = fake.calls.length;
  await app.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await app.page.waitForTimeout(200);
  assert.equal(fake.calls.length, made);
  await app.tab('Verlauf');
  await app.tab('Verlauf');
  await app.trainings().last().click();
  await app.button('KI-Zusammenfassung erstellen').waitFor();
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
  await app.page.evaluate(() => window.dispatchEvent(new Event('online')));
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

appTest('restoring a backup keeps the key of this device', async (app) => {
  await google(app);
  await app.seed();
  await turnOn(app);
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile({ sessions: [old(9)], ai: { on: false, key: 'other-key' } }));
  await app.answer('Überschreiben');
  await app.page.getByRole('status').filter({ hasText: 'wiederhergestellt' }).waitFor();
  await app.reload();
  await app.tab('Einstellungen');
  assert.ok(await toggle(app).isChecked());
  assert.equal(await app.field('Schlüssel').inputValue(), KEY);
});

appTest('a training deleted while its summary is awaited does not come back', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  const release = fake.hold();
  await train(app);
  await card(app).getByText('KI-Zusammenfassung wird erstellt').waitFor();
  assert.equal(await card(app).getAttribute('aria-busy'), 'true');
  await app.click('Training löschen');
  await app.answer('Löschen');
  release();
  await app.page.waitForTimeout(300);
  await app.reload();
  await app.tab('Verlauf');
  await app.page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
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
