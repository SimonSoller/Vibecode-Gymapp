// First start and plans; the test server itself.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import {
  appTest, daysAgo, demoPlan, MISSING, onBoth, playwright, startServer, training,
} from './helpers.js';

// Reported once here; the other files define no tests then.
if (!playwright) test('browser tests', { skip: MISSING }, () => {});

const otherPlan = () => ({
  schemaVersion: 1,
  name: 'Zweitplan',
  exercises: [{ id: 'probe-zug', name: 'Probezug', range: [8, 12], sets: 2, weightStep: 2 }],
  routines: [{ id: 'a', name: 'Tag A', blocks: [{ slots: [{ exerciseId: 'probe-zug' }] }] }],
});

onBoth('first start offers three ways to a plan, and every tab explains what is missing', async (app) => {
  const { page } = app;
  await page.getByText('Noch kein Trainingsplan vorhanden.').waitFor();
  for (const name of ['Plan importieren', 'Demo-Plan laden', 'Eigenen Plan erstellen']) assert.ok(await app.button(name).isEnabled());
  assert.equal(await app.button('Training starten').count(), 0);
  await app.tab('Auswertung');
  await page.getByText('Nach deinem ersten abgeschlossenen Training siehst du hier alle Übungen').waitFor();
  await app.tab('Verlauf');
  await page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
  await app.tab('Einstellungen');
  await page.getByText('Kein Plan geladen.').waitFor();
  await page.getByText('Noch keine Sicherung').waitFor();
  assert.ok(await app.button('CSV exportieren').isDisabled());
  assert.ok(await app.button('Für KI teilen').isDisabled());
  assert.ok(await app.button('Alle Trainings löschen').isDisabled());
  await page.getByText(/^Version \d+$/).waitFor();
  const guide = await app.button('Anleitung zum Einrichten').count();
  assert.equal(guide, app.device.startsWith('iPhone') ? 1 : 0);
});

onBoth('the demo plan shows its routines with an estimate and survives a reload', async (app) => {
  const { page } = app;
  await app.click('Demo-Plan laden');
  await page.getByRole('status').filter({ hasText: 'Plan „Demo-Plan“ geladen' }).waitFor();
  const long = app.button(/^Ganzkörper \(lang\)/);
  const short = app.button(/^Ganzkörper \(kurz\)/);
  assert.match(await long.textContent(), /ca\. 50 Min\./);
  assert.match(await short.textContent(), /ca\. 25 Min\./);
  assert.equal(await long.getAttribute('aria-pressed'), 'true');
  await short.click();
  assert.equal(await short.getAttribute('aria-pressed'), 'true');
  assert.equal(await long.getAttribute('aria-pressed'), 'false');
  await app.reload();
  await page.getByText('Demo-Plan', { exact: true }).waitFor();
  assert.equal(await app.button(/^Ganzkörper/).count(), 2);
});

appTest('an invalid plan file names its errors and changes nothing', async (app) => {
  const bad = otherPlan();
  bad.schemaVersion = 2;
  bad.exercises[0].range = [12, 8];
  bad.routines[0].blocks[0].slots[0].exerciseId = 'gibt-es-nicht';
  await app.chooseFile('Plan importieren', 'plan.json', bad);
  const dialog = app.page.getByRole('dialog', { name: 'Plan nicht importiert' });
  assert.deepEqual(await dialog.getByRole('listitem').allTextContents(), [
    'Plan, schemaVersion: muss 1 sein.',
    'Übung 1 („Probezug“), range: muss [von, bis] mit ganzen Zahlen von 1 bis 3600 sein (von ≤ bis).',
    'Routine 1, Block 1, Slot 1, exerciseId: verweist auf keine vorhandene Übung.',
  ]);
  await app.answer('OK');
  await app.chooseFile('Plan importieren', 'plan.json', '{ "name": ');
  await dialog.getByText('Die Datei ist kein gültiges JSON.').waitFor();
  await app.answer('OK');
  await app.page.getByText('Noch kein Trainingsplan vorhanden.').waitFor();
});

appTest('replacing a plan asks first; the demo plan is only offered without one', async (app) => {
  const { page } = app;
  await app.seed({ plan: demoPlan() });
  await app.tab('Einstellungen');
  await app.chooseFile('Plan importieren', 'plan.json', otherPlan());
  const dialog = page.getByRole('dialog', { name: 'Plan ersetzen?' });
  await dialog.getByText('„Demo-Plan“ wird durch „Zweitplan“ ersetzt').waitFor();
  await app.answer('Abbrechen');
  await page.getByText('Demo-Plan', { exact: true }).waitFor();
  await app.chooseFile('Plan importieren', 'plan.json', otherPlan());
  await app.answer('Ersetzen');
  await page.getByText('Zweitplan', { exact: true }).waitFor();
  assert.equal(await app.button('Demo-Plan laden').count(), 0);
  await app.tab('Training');
  assert.equal(await app.button(/^Tag A/).count(), 1);
});

appTest('the start button comes before the hints, however many there are', async (app) => {
  const done = { 'demo-kniebeuge': [[20, 10, 1], [20, 10, 1], [20, 10, 0]] };
  await app.seed({ sessions: [21, 14, 7].map((days, i) => training({ id: `a${i}`, date: daysAgo(days), done })) });
  const top = (locator) => locator.boundingBox().then((box) => box.y);
  const start = await top(app.button('Training starten'));
  assert.ok(start > await top(app.field('Körpergewicht (kg)')));
  assert.ok(start < await top(app.page.getByRole('heading', { name: 'Steigerung steht an' })));
  assert.ok(start < await top(app.page.getByRole('heading', { name: /noch keine Sicherung$/ })));
});

if (playwright) {
  test('the test server serves nothing outside the repository', async () => {
    const server = await startServer();
    const status = (path) => new Promise((done, fail) => {
      request(server.origin, { path }, (response) => { response.resume(); done(response.statusCode); }).on('error', fail).end();
    });
    try {
      assert.equal(await status('/Vibecode-Gymapp/index.html'), 200);
      assert.equal(await status('/index.html'), 404);
      for (const path of ['/Vibecode-Gymapp/../../etc/hostname', '/Vibecode-Gymapp/..%2f..%2fetc%2fhostname',
        '/Vibecode-Gymapp/%2fetc%2fhostname', '/Vibecode-Gymapp/.git']) {
        assert.notEqual(await status(path), 200, path);
      }
    } finally {
      await server.close();
    }
  });
}
