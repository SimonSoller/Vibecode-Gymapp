// What depends on the device: rest timer, offline use and updates.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANDROID, appTest, closeProfile, IPHONE, NOW, onBoth, openProfile, ROOT, startServer,
} from './helpers.js';

const shortcut = (seconds) => `shortcuts://run-shortcut?name=Pausentimer&input=text&text=${seconds}`;
const navigations = (app) => app.page.evaluate(() => window.__test.navigations);
/** Clicks within one script and returns the apps asked for before anything else could happen. */
const tapAndSee = (locator) => locator.evaluate((el) => {
  const before = window.__test.navigations.length;
  el.click();
  return window.__test.navigations.slice(before);
});

appTest('iPhone: a work set starts the shortcut within the tap, warm-ups and the last set of an exercise do not', { device: IPHONE }, async (app) => {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  const knee = app.exercise('Kniebeuge');
  assert.deepEqual(await tapAndSee(knee.getByRole('button', { name: 'Aufwärmsatz abhaken' }).first()), []);
  assert.deepEqual(await tapAndSee(app.button('Satz 1 abhaken', knee)), [shortcut(150)]);
  assert.deepEqual(await tapAndSee(app.button('Satz 1 wieder öffnen', knee)), []);
  await app.check('Liegestütz', 'Satz 1'); // a real tap
  assert.deepEqual(await navigations(app), [shortcut(150), shortcut(90)]);
  assert.equal(await app.page.getByRole('timer').isVisible(), false);
  await app.check('Kniebeuge', 'Satz 1');
  await app.show('Kniebeuge');
  assert.deepEqual(await tapAndSee(app.button('Satz 2 abhaken', app.exercise('Kniebeuge'))), [], 'the last of the exercise');
  // In a superset the rest goes on between its exercises, until the last set of the whole.
  await app.check('Liegestütz', 'Satz 2');
  await app.check('Kabelrudern', 'Satz 1');
  await app.show('Kabelrudern');
  assert.deepEqual(await tapAndSee(app.button('Satz 2 abhaken', app.exercise('Kabelrudern'))), [], 'the last of the superset');
  assert.deepEqual(await navigations(app), [150, 90, 150, 90, 120].map(shortcut));
  // Opened again and ticked again: nothing is left after it.
  await app.show('Kniebeuge');
  await app.click('Satz 1 wieder öffnen', app.exercise('Kniebeuge'));
  assert.deepEqual(await tapAndSee(app.button('Satz 1 abhaken', app.exercise('Kniebeuge'))), []);
});

appTest('iPhone: test button and set-up guide', { device: IPHONE }, async (app) => {
  await app.tab('Einstellungen');
  assert.deepEqual(await tapAndSee(app.button('Timer testen (10 s)')), [shortcut(10)]);
  await app.click('Anleitung zum Einrichten');
  const guide = app.page.getByRole('dialog', { name: 'Pausentimer einrichten' });
  await guide.getByText('benenne den Kurzbefehl genau „Pausentimer“').waitFor();
  assert.deepEqual(await tapAndSee(app.button('Kurzbefehl anlegen', guide)), ['shortcuts://create-shortcut']);
  assert.deepEqual(await tapAndSee(app.button('Timer testen', guide)), [shortcut(10)]);
  await app.answer('Schließen');
});

appTest('Android: the countdown runs, survives a reload, ends with a vibration and stops', { device: ANDROID, clock: 'install' }, async (app) => {
  const { page } = app;
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
  const timer = page.getByRole('timer');
  const shows = async (text) => timer.getByText(text, { exact: true }).waitFor();
  await app.check('Kniebeuge', 'Aufwärmsatz');
  assert.equal(await timer.isVisible(), false);
  await app.check('Kniebeuge', 'Satz 1');
  await shows('Pause 2:30');
  assert.deepEqual(await navigations(app), []);
  await page.clock.runFor(60000);
  await shows('Pause 1:30');
  await app.reload();
  await shows('Pause 1:30');
  await page.clock.runFor(90500);
  await shows('Pause vorbei');
  assert.ok((await page.evaluate(() => window.__test.vibrations)).some((v) => Array.isArray(v)), 'vibrated');
  await app.click('OK', timer);
  await timer.waitFor({ state: 'hidden' });

  // Opening another block and the move to the next one pause taps, and the page's clock stands still.
  const check = async (exercise, set) => {
    await page.clock.runFor(400);
    await app.show(exercise);
    await page.clock.runFor(400);
    await app.check(exercise, set);
  };
  await check('Liegestütz', 'Satz 1');
  await shows('Pause 1:30');
  await app.click('Stopp', timer);
  await timer.waitFor({ state: 'hidden' });
  await check('Kabelrudern', 'Satz 1');
  await shows('Pause 2:00');
  await app.click('Satz 1 wieder öffnen', app.exercise('Kabelrudern'));
  await timer.waitFor({ state: 'hidden' });
  await check('Kniebeuge', 'Satz 2');
  await timer.waitFor({ state: 'hidden' }); // the last set of an exercise: no rest
  // Between the exercises of a superset it goes on, the last set of the whole ends a running one.
  await check('Liegestütz', 'Satz 2');
  await shows('Pause 1:30');
  await check('Kabelrudern', 'Satz 1');
  await shows('Pause 2:00');
  await check('Kabelrudern', 'Satz 2');
  await timer.waitFor({ state: 'hidden' });
  // A finished exercise, opened and ticked again, starts none.
  await page.clock.runFor(400);
  await app.show('Kniebeuge');
  await page.clock.runFor(400);
  await app.click('Satz 1 wieder öffnen', app.exercise('Kniebeuge'));
  await page.clock.runFor(400);
  await app.click('Satz 1 abhaken', app.exercise('Kniebeuge'));
  await page.getByText('6/7 Sätze').waitFor();
  assert.equal(await timer.isVisible(), false);
  await check('Unterarmstütz', 'Satz 1');

  await app.tab('Einstellungen');
  await page.clock.runFor(400);
  await app.click('Timer testen (10 s)');
  await shows('Pause 0:10');
  assert.equal(await app.button('Anleitung zum Einrichten').count(), 0);
});

/** A profile with a server of its own, whose service worker has installed. */
async function installed(options) {
  const server = await startServer();
  const app = await openProfile({ ...options, server, serviceWorker: true });
  await app.load();
  await app.page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  return { app, server };
}

onBoth('after one visit the app works without a connection', { load: false }, async ({ device }, t) => {
  const { app, server } = await installed({ device });
  t.after(() => server.close());
  server.down = true;
  await app.context.setOffline(true);
  await app.reload();
  await app.click('Demo-Plan laden');
  await app.page.getByRole('status').filter({ hasText: 'geladen' }).waitFor();
  await app.tab('Auswertung');
  await app.tab('Verlauf');
  await app.tab('Einstellungen');
  await app.tab('Training');
  await app.start();
  await app.reload();
  await app.button('Beenden').waitFor();
  await closeProfile(app);
});

appTest('a new version is offered outside a workout and installs', { load: false }, async (_, t) => {
  const { app, server } = await installed({});
  t.after(() => server.close());
  const { page } = app;
  const version = async () => {
    await app.tab('Einstellungen');
    return Number((await page.getByText(/^Version \d+$/).textContent()).split(' ')[1]);
  };
  const old = await version();
  await app.tab('Training');
  await app.click('Demo-Plan laden');
  await app.start();

  // The next release: another service worker file and a raised version number.
  const source = (file) => readFileSync(join(ROOT, file), 'utf8');
  server.overrides.set('sw.js', `${source('sw.js').replace(/(const VERSION = ')[^']*(';)/, '$1next$2')}\n// next\n`);
  server.overrides.set('version.js', source('version.js').replace(/BUILD = \d+/, `BUILD = ${old + 1}`));
  await app.reload();
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  const offer = page.getByRole('heading', { name: 'Update verfügbar' });
  assert.equal(await offer.count(), 0, 'not during a workout');
  assert.equal(await version(), old, 'the old version stays until asked');
  await app.tab('Training');
  await app.click('Training verwerfen');
  await app.answer('Verwerfen');
  await offer.waitFor();
  const loaded = page.waitForEvent('load');
  await app.click('Jetzt installieren');
  await loaded;
  await app.ready();
  assert.equal(await offer.count(), 0);
  assert.equal(await version(), old + 1);
  await closeProfile(app);
});
