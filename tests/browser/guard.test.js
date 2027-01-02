// Protection against accidents: a second tap on a page that has only just appeared, and a workout that
// is saved once more while it is ending.
import assert from 'node:assert/strict';
import { appTest, backupFile, daysAgo, NOW, training } from './helpers.js';

const sessions = () => [training({
  id: 'g1',
  date: daysAgo(7),
  done: { 'demo-kniebeuge': [[30, 8]], 'demo-rudern': [[15, 10]], 'demo-liegestuetz': [[0, 10]], 'demo-plank': [[0, 40]] },
})];

// The page's clock stands still, so a tap after a change of view is certainly „at once“; runFor lets the
// time pass. page.mouse is used because click() would wait by itself.
const freeze = (app) => app.page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
const pause = (app) => app.page.clock.runFor(400);
async function centre(locator) {
  const box = await locator.boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
}
const tap = async (app, locator) => app.page.mouse.click(...await centre(locator));

appTest('a double tap on „‹ Auswertung“ opens nothing', { clock: 'install' }, async (app) => {
  await app.seed({ sessions: sessions() });
  // Low enough that the list can be scrolled until a row lies where the back link will be.
  await app.page.setViewportSize({ width: 390, height: 390 });
  await app.tab('Auswertung');
  const row = app.button(/^Kniebeuge /);
  await row.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const at = await centre(row);
  await freeze(app);
  await app.page.mouse.click(...at);
  await app.heading('Kniebeuge').waitFor();
  await pause(app);
  const back = await centre(app.button('Auswertung', app.main()));
  await app.page.mouse.click(...back);
  await app.heading('Auswertung').waitFor();
  await app.page.mouse.click(...back);
  await app.settle();
  assert.equal(await app.heading().textContent(), 'Auswertung');
  await pause(app);
  await app.page.mouse.click(...back); // the same spot does open something once the pause is over
  await app.heading().filter({ hasNotText: 'Auswertung' }).waitFor();
});

appTest('a double tap on „Training starten“ checks nothing', { clock: 'install' }, async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.page.setViewportSize({ width: 390, height: 390 });
  // Where the first check button of the workout will be.
  await app.start('Ganzkörper (kurz)');
  const target = await centre(app.button('Aufwärmsatz abhaken').first());
  await app.click('Training verwerfen');
  await app.answer('Verwerfen');
  const start = app.button('Training starten');
  await start.evaluate((el, y) => {
    const box = el.getBoundingClientRect();
    document.querySelector('main').scrollTop += box.top + box.height / 2 - y;
  }, target[1]);
  const box = await start.boundingBox();
  assert.ok(box.y < target[1] && box.y + box.height > target[1] && box.x < target[0] && box.x + box.width > target[0],
    'both buttons are under the same spot');
  await freeze(app);
  await page.mouse.click(...target);
  await app.button('Beenden').waitFor();
  await page.mouse.click(...target);
  await app.settle();
  assert.equal(await app.button('Aufwärmsatz wieder öffnen').count(), 0);
  await pause(app);
  await page.mouse.click(...target);
  await app.button('Aufwärmsatz wieder öffnen').waitFor();
});

appTest('a tap right after a tap on the tab bar counts', { clock: 'install' }, async (app) => {
  const bar = app.page.getByRole('navigation');
  await app.seed({ sessions: sessions() });
  await freeze(app);
  await tap(app, app.button('Verlauf', bar));
  await app.heading('Verlauf').waitFor();
  await tap(app, app.button(/13\.03\.2026/));
  await app.heading('Ganzkörper (kurz)').waitFor();
  await pause(app); // the one this tap inside the page started
  await tap(app, app.button('Training', bar));
  await app.heading('Training').waitFor();
  const short = app.routine(/^Ganzkörper \(kurz\)/);
  await tap(app, app.routine(/^Ganzkörper \(lang\)/));
  assert.equal(await short.isChecked(), false);
  await tap(app, short);
  assert.equal(await short.isChecked(), true);
  // Also when the tab bar leads back from a detail to its list.
  await tap(app, app.button('Verlauf', bar));
  await app.heading('Ganzkörper (kurz)').waitFor();
  await tap(app, app.button('Verlauf', bar));
  await app.heading('Verlauf').waitFor();
  await tap(app, app.button(/13\.03\.2026/));
  await app.heading('Ganzkörper (kurz)').waitFor();
});

// Taps and, from that moment until `shown` is on the page, keeps reporting that the app was hidden or
// shown again, which makes it save the running workout. That must not bring back one that is ending.
async function tapWhileHiding(app, button, shown) {
  await button.and(app.page.locator(':enabled')).waitFor();
  await button.evaluate((el, text) => new Promise((done, fail) => {
    const channel = new MessageChannel();
    const until = Date.now() + 5000;
    const real = performance.now();
    let after = 0;
    let turns = 0;
    // Every so often a real pause: a loop of messages alone takes a whole core, which on a busy machine the
    // ending it waits for needs.
    const again = () => {
      turns += 1;
      if (turns % 50) channel.port2.postMessage(0);
      else setTimeout(() => channel.port2.postMessage(0), 2);
    };
    // Only while few writes are waiting: every event saves, and an unbounded queue of saves would hold up
    // the ending itself for as long as the machine is slow.
    const hide = () => {
      if (window.__test.writes < 3) document.dispatchEvent(new Event('visibilitychange'));
    };
    channel.port1.onmessage = () => {
      hide();
      if (document.body.textContent.includes(text)) after += 1;
      if (after > 20) done();
      else if (Date.now() > until || performance.now() - real > 5000) fail(new Error(`„${text}“ never showed`));
      else again();
    };
    el.click();
    hide();
    channel.port2.postMessage(0);
  }), shown);
}

async function running(app) {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  await app.check('Kniebeuge', 'Satz 1');
  await app.settle();
}

/** The app opened again has no workout left. */
async function reopened(app) {
  await app.reload();
  await app.button('Training starten').waitFor();
  assert.equal(await app.button('Beenden').count(), 0);
}

appTest('a finished workout does not come back when the app is hidden at once', { clock: 'real' }, async (app) => {
  await running(app);
  await app.click('Beenden');
  await tapWhileHiding(app, app.button('Beenden', app.dialog()), 'Zusammenfassung');
  await reopened(app);
  await app.tab('Verlauf');
  assert.equal(await app.trainings().count(), 1);
});

appTest('a discarded workout does not come back when the app is hidden at once', { clock: 'real' }, async (app) => {
  await running(app);
  await app.click('Training verwerfen');
  await tapWhileHiding(app, app.button('Verwerfen', app.dialog()), 'Training starten');
  await reopened(app);
});

appTest('a replaced workout does not come back when the app is hidden at once', { clock: 'real' }, async (app) => {
  await running(app);
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile());
  await tapWhileHiding(app, app.button('Überschreiben', app.dialog()), 'Sicherung wiederhergestellt');
  await app.tab('Training');
  await reopened(app);
});
