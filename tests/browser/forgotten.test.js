// Finishing a workout long after its last tick.
import assert from 'node:assert/strict';
import { appTest, NOW, onBoth, training, daysAgo } from './helpers.js';

const minutes = (n) => new Date(Date.parse(NOW) + n * 60000);
const later = (app, n) => app.page.clock.setFixedTime(minutes(n));
const question = (app) => app.page.getByRole('dialog', { name: 'Wann warst du fertig?' });
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ');

// Started at 10:00, the only tick at 10:58.
async function ticked(app) {
  await app.start('Ganzkörper (kurz)');
  await later(app, 58);
  await app.check('Kniebeuge', 'Satz 1');
  await app.settle();
}

// What the database holds.
const stored = (app) => app.page.evaluate(() => new Promise((done) => {
  indexedDB.open('workout-tracker').onsuccess = (open) => {
    const tx = open.target.result.transaction(['sessions', 'kv']);
    const sessions = tx.objectStore('sessions').getAll();
    const active = tx.objectStore('kv').get('active');
    tx.oncomplete = () => { open.target.result.close(); done({ sessions: sessions.result, active: active.result }); };
  };
}));

appTest('finishing within 20 minutes of the last tick asks nothing new', async (app) => {
  await app.seed();
  await ticked(app);
  await later(app, 78);
  await app.click('Beenden');
  await app.page.getByRole('dialog', { name: 'Training beenden?' }).waitFor();
  assert.equal(await question(app).count(), 0);
  await app.answer('Beenden');
  await app.button('Training löschen').waitFor();
  await app.settle();
  assert.equal((await stored(app)).sessions[0].endedAt, minutes(78).toISOString());
});

for (const [label, end, duration] of [['Nach dem letzten Satz', 58, '58 min'], ['Jetzt', 192, '192 min']]) {
  onBoth(`long after the last tick, also after a restart: „${label}“`, async (app) => {
    await app.seed();
    await ticked(app);
    await later(app, 192);
    await app.reload();
    await app.click('Beenden');
    const ask = question(app);
    await ask.waitFor();
    assert.match(await text(ask), /Arbeitssätze sind noch offen und werden nicht gespeichert\./);
    assert.match(await text(app.button(/^Nach dem letzten Satz/, ask)), /10:58 Uhr · 58 Min\./);
    assert.match(await text(app.button(/^Jetzt/, ask)), /Jetzt ?3 Std\. 12 Min\./);
    await app.answer('Abbrechen');
    await app.button('Beenden').waitFor();
    assert.equal(await app.page.getByRole('dialog').count(), 0);
    await app.click('Beenden');
    await app.click(new RegExp(`^${label}`), question(app));
    await app.button('Training löschen').waitFor();
    assert.equal(await app.page.getByRole('dialog').count(), 0, 'one question only');
    assert.match(await text(app.main()), new RegExp(`10:00 Uhr · ${duration}`));
    await app.settle();
    const { sessions } = await stored(app);
    assert.equal(sessions[0].endedAt, minutes(end).toISOString());
    assert.doesNotMatch(JSON.stringify(sessions), /tickedAt/);
    await app.tab('Einstellungen');
    assert.doesNotMatch((await app.shareFile('Sicherung erstellen')).text, /tickedAt/);
  });
}

appTest('a backup made before finishing does not count for that training', async (app) => {
  await app.seed({ sessions: [1, 2].map((n) => training({ id: `s${n}`, date: daysAgo(n), done: { 'demo-kniebeuge': [[30, 8]] } })) });
  await ticked(app);
  await later(app, 100);
  await app.tab('Einstellungen');
  await app.shareFile('Sicherung erstellen');
  await app.tab('Training');
  await later(app, 192);
  await app.click('Beenden');
  await app.click(/^Nach dem letzten Satz/, question(app));
  await app.button('Training löschen').waitFor();
  await app.reload();
  // 30 days later one training is enough for the reminder.
  await later(app, 31 * 24 * 60);
  await app.reload();
  await app.page.getByText('1 Training seit der letzten Sicherung').waitFor();
});

appTest('a duration shortened by hand to before the last backup is reminded of', async (app) => {
  await app.seed();
  await later(app, -300);
  await app.tab('Einstellungen');
  await app.shareFile('Sicherung erstellen');
  await later(app, 0);
  // Finished after that backup: begun ten hours ago, „ended“ an hour ago.
  const done = training({ id: 's', date: minutes(-600).toISOString(), done: { 'demo-kniebeuge': [[30, 8]] } });
  await app.seed({ plan: null, sessions: [{ ...done, endedAt: minutes(-60).toISOString() }] });
  await app.tab('Verlauf');
  await app.trainings().first().click();
  const field = app.field('Dauer des Trainings (Minuten)');
  await field.fill('60');
  await field.blur();
  await app.settle();
  // 30 days after a backup one training is enough.
  await later(app, 31 * 24 * 60);
  await app.reload();
  await app.page.getByText('1 Training seit der letzten Sicherung').waitFor();
});

appTest('the time of the last tick counts on after a restart and stays through „Rückgängig“', async (app) => {
  const { page } = app;
  const week = training({
    id: 'week', date: daysAgo(7), bodyweight: 80,
    done: { 'demo-kniebeuge': [[30, 10, 1], [30, 10, 1]], 'demo-rudern': [[15, 12, 0], [15, 9, 2]] },
  });
  await app.seed({ sessions: [week] });
  await ticked(app);
  const tick = minutes(58).toISOString();
  const left = async () => Number((await page.locator('#remaining').textContent()).match(/\d+/)[0]);
  const before = await left();
  await later(app, 68);
  await app.reload();
  assert.ok(await left() < before, 'counted on from the tick');

  const undo = async () => {
    await app.click('Rückgängig');
    await app.settle();
    assert.equal((await stored(app)).active.tickedAt, tick);
  };
  await app.click('Zeit wird knapp');
  const sheet = page.getByRole('dialog', { name: 'Zeit wird knapp' });
  await sheet.waitFor();
  await page.waitForTimeout(450); // a sheet takes no tap right after it opened
  await sheet.getByRole('checkbox', { name: /^Unterarmstütz / }).click();
  await app.click('Kürzen', sheet);
  await sheet.waitFor({ state: 'detached' });
  await undo();

  await app.show('Kniebeuge');
  await app.set('Kniebeuge', 'Satz 2').click();
  await app.button(/^Vorschlag übernehmen: /, app.exercise('Kniebeuge')).click();
  await undo();

  await app.click('Mehr zu Kniebeuge');
  await app.click('Satz entfernen', app.dialog());
  await undo();
});
