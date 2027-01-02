// The AI summary against a fake Google: the switch and the key, the card of a training, the test in the settings.
// The key is obviously fake and the answers are invented.
import assert from 'node:assert/strict';
import { appTest, backupFile, onBoth, training } from './helpers.js';
import {
  appear, appears, card, eventually, expectRefusals, google, HELIUM, hide, HYDROGEN, KEY, look, model, old, POINTS, result, shown, stored, takenOff, testButton, toggle, train, turnOn, until, WORKING,
} from './ai-helpers.js';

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
