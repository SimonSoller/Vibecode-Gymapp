// The back gesture, the back links, tabs, scroll positions and dialogs.
import assert from 'node:assert/strict';
import { appTest, daysAgo, onBoth, training } from './helpers.js';

const many = (count = 30) => Array.from({ length: count }, (_, i) => (
  training({ id: `n${i}`, date: daysAgo(i + 1), done: { 'demo-kniebeuge': [[30, 8]] } })));

const entries = (app) => app.page.evaluate(() => history.length);
const atHeading = (app, name) => app.heading(name).waitFor();

onBoth('back goes up one level at a time, through every level', async (app) => {
  await app.seed({ sessions: many(3) });
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await atHeading(app, 'Kniebeuge');
  await app.button(/^19\.03\.2026/).click(); // a training, shown on the history tab
  await atHeading(app, 'Ganzkörper (kurz)');
  await app.back();
  await atHeading(app, 'Kniebeuge');
  await app.back();
  await atHeading(app, 'Auswertung');

  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.button(/^Ganzkörper \(lang\)/).click();
  await app.button(/^Kniebeuge 3 Sätze/).click();
  await atHeading(app, 'Kniebeuge');
  await app.back();
  await atHeading(app, 'Ganzkörper (lang)');
  await app.back();
  await atHeading(app, 'Plan bearbeiten');
  await app.back();
  await atHeading(app, 'Einstellungen');
});

appTest('back links and a tap on the open tab return to the list without adding history', async (app) => {
  await app.seed({ sessions: many(3) });
  const round = async () => {
    await app.tab('Verlauf');
    await app.button(/19\.03\.2026/).click();
    await app.click('Verlauf', app.main());
    await atHeading(app, 'Verlauf');
    await app.button(/19\.03\.2026/).click();
    await atHeading(app, 'Ganzkörper (kurz)');
    await app.tab('Verlauf');
    await app.tab('Auswertung');
    await app.button(/^Kniebeuge /).click();
    await app.click('Auswertung', app.main());
    await atHeading(app, 'Auswertung');
    await app.tab('Einstellungen');
    await app.click('Plan bearbeiten');
    await app.button(/^Ganzkörper \(lang\)/).click();
    await app.button(/^Kniebeuge 3 Sätze/).click();
    await atHeading(app, 'Kniebeuge');
    await app.tab('Einstellungen'); // three levels up at once
    await atHeading(app, 'Einstellungen');
    await app.tab('Training');
  };
  await round();
  const after = await entries(app);
  await round();
  await round();
  assert.equal(await entries(app), after);
});

appTest('each tab keeps its open view while switching', async (app) => {
  await app.seed({ sessions: many(3) });
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await app.click('Gewicht');
  await app.tab('Verlauf');
  await app.click('Auswertung', app.page.getByRole('navigation'));
  await atHeading(app, 'Kniebeuge');
  assert.equal(await app.button('Gewicht').getAttribute('aria-pressed'), 'true');
  await app.tab('Verlauf');
  await app.button(/19\.03\.2026/).click();
  await app.click('Auswertung', app.page.getByRole('navigation'));
  await atHeading(app, 'Kniebeuge');
  assert.equal(await app.button('Auswertung', app.page.getByRole('navigation')).getAttribute('aria-current'), 'page');
  await app.click('Verlauf', app.page.getByRole('navigation'));
  await atHeading(app, 'Ganzkörper (kurz)');
});

onBoth('going back restores the scroll position of the list', async (app) => {
  await app.seed({ sessions: many(45) });
  await app.tab('Verlauf');
  // The 40th row: long lists may be filled in two steps.
  const target = app.button(/08\.02\.2026/);
  await target.waitFor();
  assert.equal(await app.trainings().count(), 45);
  await target.scrollIntoViewIfNeeded();
  const top = await app.scrollTop();
  assert.ok(top > 200, `the list is scrolled (${top})`);
  await target.click();
  await atHeading(app, 'Ganzkörper (kurz)');
  assert.equal(await app.scrollTop(), 0);
  await app.back();
  await atHeading(app, 'Verlauf');
  assert.equal(await app.scrollTop(), top);
  await target.click();
  await app.click('Verlauf', app.main());
  await atHeading(app, 'Verlauf');
  assert.equal(await app.scrollTop(), top);
});

appTest('back with an open dialog, menu or picker closes only that', async (app) => {
  const { page } = app;
  await app.seed({ sessions: many(3) });
  await app.tab('Verlauf');
  await app.button(/19\.03\.2026/).click();
  const before = await entries(app);
  // One event for going back, one for returning to where we were.
  const dismiss = async () => {
    await app.back(2);
    await app.dialog().waitFor({ state: 'detached' });
  };
  await app.click('Training löschen');
  await dismiss();
  await atHeading(app, 'Ganzkörper (kurz)');
  await app.click('Training löschen');
  await dismiss();
  assert.equal(await entries(app), before);
  await app.back();
  await atHeading(app, 'Verlauf');

  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await app.tab('Training'); // the workout, with history behind it
  await app.click('Mehr zu Kniebeuge');
  await dismiss();
  await app.click('Übung hinzufügen');
  await app.click('Neue Übung anlegen', app.dialog());
  await app.back(2);
  await page.getByRole('dialog', { name: 'Übung hinzufügen' }).waitFor(); // from creating back to the list
  await dismiss();
  await app.click('Training verwerfen');
  await dismiss();
  await app.heading('Ganzkörper (kurz)').waitFor();
  await page.getByText('0/7 Sätze').waitFor();
});

appTest('after a reload the app starts on the training tab and navigation still works', async (app) => {
  await app.seed({ sessions: many(3) });
  await app.start('Ganzkörper (kurz)');
  await app.tab('Verlauf');
  await app.button(/19\.03\.2026/).click();
  await app.reload();
  await app.button('Beenden').waitFor();
  await app.tab('Verlauf');
  await app.button(/19\.03\.2026/).click();
  await app.back();
  await atHeading(app, 'Verlauf');
});

appTest('after finishing, back leads to the list of trainings', async (app) => {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  await app.check('Kniebeuge', 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');
  await app.page.getByRole('heading', { name: 'Zusammenfassung' }).waitFor();
  await app.back();
  await atHeading(app, 'Verlauf');
});
