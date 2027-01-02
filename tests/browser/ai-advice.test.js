// The advised change of the plan, and how a key that works folds away. The parts all tests of the summary share
// are in ai-helpers.js.
import assert from 'node:assert/strict';
import { appTest, backupFile, onBoth, training } from './helpers.js';
import {
  appears, card, eventually, expectRefusals, google, HELIUM, KEY, look, old, POINTS, result, shown, testButton, toggle, train, turnOn,
} from './ai-helpers.js';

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
