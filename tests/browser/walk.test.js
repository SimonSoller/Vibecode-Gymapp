// Walking: created in the editor, logged with minutes and level, without RIR or rest, shortened when short of time.
import assert from 'node:assert/strict';
import { appTest, daysAgo, IPHONE, onBoth, training } from './helpers.js';

const WALK = 'Gehen (Laufband)';
const KNEE = 'Kniebeuge';
const ROUTINE = 'Ganzkörper (kurz)';

const pause = () => new Promise((done) => setTimeout(done, 450));

/** A new walking exercise at the end of the short routine, made in the editor. */
async function addWalk(app) {
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.button(/^Ganzkörper \(kurz\)/).click();
  await app.click('Übung hinzufügen');
  const picker = app.page.getByRole('dialog', { name: 'Übung hinzufügen', exact: true });
  await app.field('Übung suchen', picker).fill(WALK);
  await app.click(`„${WALK}“ neu anlegen`, picker);
  const form = app.page.getByRole('dialog', { name: 'Neue Übung', exact: true });
  // The name says what is counted, and a walk has no load to choose.
  assert.equal(await app.button('Minuten', form).getAttribute('aria-pressed'), 'true');
  assert.equal(await form.getByRole('group', { name: 'Belastung' }).count(), 0);
  await app.click('Anlegen', form);
  await app.button(`${WALK}: Aktionen`).waitFor();
}

const inWorkout = async (app) => {
  await app.tab('Training');
  await app.start(ROUTINE);
  await app.show(WALK);
};
const finish = async (app) => {
  await app.click('Beenden');
  await app.answer('Beenden');
  await app.heading(ROUTINE).waitFor();
};

onBoth('a walk from the editor to the evaluation', async (app) => {
  await app.seed();
  await addWalk(app);
  assert.match(await app.button(new RegExp(`^${WALK.replace(/[()]/g, '\\$&')}`)).first().innerText(), /30 Min\./);
  await app.button(new RegExp(`^Gehen \\(Laufband\\)\\s`)).click();
  await app.heading(WALK).waitFor();
  assert.equal(await app.field('Dauer (Min.)').inputValue(), '30');
  for (const gone of ['Pause (Sekunden)', 'Aufwärmsätze', 'Gewichtsschritt (kg)', 'Wiederholungen von']) {
    assert.equal(await app.field(gone).count(), 0, gone);
  }

  await inWorkout(app);
  const part = app.exercise(WALK);
  assert.doesNotMatch(await part.innerText(), /RIR|Pause|kg|Gewicht|Vorschlag/);
  await app.set(WALK, 'Satz 1').click();
  await app.field('Stufe', part).fill('5,5');
  await app.click('Stufe erhöhen', part);
  await app.click('Stufe verringern', part);
  await app.field('Minuten', part).fill('35');
  assert.equal(await part.getByRole('button', { name: /RIR|Vorschlag/ }).count(), 0);
  assert.equal(await app.field('Gewicht (kg)', part).count(), 0);
  await app.check(WALK, 'Satz 1');
  await pause();
  assert.equal(await app.page.getByRole('group', { name: /^RIR für / }).count(), 0, 'no question');
  assert.deepEqual(await app.page.evaluate(() => window.__test.navigations), [], 'no timer of the iPhone');
  assert.equal(await app.page.getByRole('timer').count(), 0, 'no countdown');
  await finish(app);
  assert.match(await app.main().innerText(), /35 Min\. · Stufe 5,5/);
  assert.doesNotMatch(await app.main().innerText(), /★|Steigern/);

  // The history edits the same two fields.
  await app.button(/^Satz 1 bearbeiten: 35 Min\./).click();
  assert.equal(await app.field('Minuten').inputValue(), '35');
  assert.equal(await app.field('Stufe').inputValue(), '5,5');
  assert.equal(await app.button(/^RIR/).count(), 0);

  await inWorkout(app);
  assert.match((await app.sets(WALK))[0], /35 Min\. · Stufe 5,5.*Letztes Mal: 35 Min\. · Stufe 5,5/);
  await app.check(WALK, 'Satz 1');
  await pause();
  await finish(app);

  await app.tab('Auswertung');
  await app.button(/^Gehen \(Laufband\)/).click();
  await app.heading(WALK).waitFor();
  await app.button('Minuten').waitFor();
  await app.button('Stufe').click();
  const shown = await app.main().innerText();
  assert.match(shown, /Stufe 5,5/);
  assert.doesNotMatch(shown, /Bestleistung|★|Muskeln|Stagniert|%/);
});

appTest('short of time the walk gets shorter; the next full training has its length again', { device: IPHONE }, async (app) => {
  const before = training({ id: 'before', date: daysAgo(7), done: { 'demo-kniebeuge': [[30, 8], [30, 8]] } });
  await app.seed({ sessions: [before] });
  await addWalk(app);
  await app.tab('Training');
  await app.routine(/^Ganzkörper \(kurz\)/).click();
  await app.click(/^Zeit heute/);
  const sheet = app.page.getByRole('dialog', { name: 'Zeit heute' });
  await sheet.waitFor();
  await pause(); // a sheet takes no tap right after it opened
  await app.click('Zeit verringern', sheet);
  await app.click('Zeit verringern', sheet);
  // The sheet leaves out what a name says in brackets.
  const row = sheet.locator('label', { hasText: 'Gehen' });
  const shortened = (await row.innerText()).match(/(\d+) statt 30\sMin\./);
  assert.ok(shortened, await row.innerText());
  await app.click('Fertig', sheet);
  await app.click('Training starten');
  await app.button('Beenden').waitFor();
  await app.show(WALK);
  assert.match((await app.sets(WALK))[0], new RegExp(`: ${shortened[1]} Min\\.`));
  await app.check(WALK, 'Satz 1');
  await pause();
  await finish(app);
  await app.tab('Training');
  await app.start(ROUTINE);
  assert.match((await app.sets(WALK))[0], /: 30 Min\./);
});
