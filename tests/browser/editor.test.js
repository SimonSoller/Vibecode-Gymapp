// The plan editor: every action, valid and invalid input, limits and a plan from scratch.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, onBoth, training } from './helpers.js';

const toRoutine = async (app, name) => {
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.button(new RegExp(`^${name.replace(/[()]/g, '\\$&')}`)).click();
  await app.heading(name).waitFor();
};

/** Exercises, supersets and alternatives of the routine shown, top to bottom. */
async function outline(app) {
  const known = demoPlan().exercises.map((e) => e.name);
  const lines = (await app.main().innerText()).split('\n').map((l) => l.trim());
  return lines.filter((l) => known.includes(l) || l.startsWith('oder ') || l === 'Supersatz' || l === 'Testzug');
}

const START = ['Kniebeuge', 'oder Beinpresse', 'Klimmzug mit Unterstützung', 'Supersatz', 'Liegestütz', 'Kabelrudern', 'Bizepscurl', 'Unterarmstütz'];

async function act(app, exercise, action) {
  await app.click(`${exercise}: Aktionen`);
  await app.click(action, app.page.getByRole('dialog', { name: exercise, exact: true }));
}
const pick = (app, title, name) => app.button(new RegExp(`^${name}`), app.page.getByRole('dialog', { name: title, exact: true })).click();
const step = (app, label, direction = 'erhöhen') => app.click(`${label} ${direction}`);
const error = (app, text) => app.page.getByRole('alert').getByText(text).waitFor();
const disabled = async (app, name) => assert.ok(await app.button(name).isDisabled(), `${name} is disabled`);

onBoth('routine actions: move, superset, alternatives, replace, add, remove', async (app) => {
  await app.seed();
  await toRoutine(app, 'Ganzkörper (lang)');
  assert.deepEqual(await outline(app), START);

  await app.click('Kniebeuge: Aktionen');
  let menu = app.page.getByRole('dialog', { name: 'Kniebeuge', exact: true });
  assert.ok(await app.button('Nach oben', menu).isDisabled());
  assert.ok(await app.button('Mit voriger Übung als Supersatz', menu).isDisabled());
  await app.click('Nach unten', menu);
  assert.deepEqual((await outline(app)).slice(0, 3), ['Klimmzug mit Unterstützung', 'Kniebeuge', 'oder Beinpresse']);
  await act(app, 'Kniebeuge', 'Nach oben');
  assert.deepEqual(await outline(app), START);

  await act(app, 'Unterarmstütz', 'Mit voriger Übung als Supersatz');
  assert.deepEqual((await outline(app)).slice(-3), ['Supersatz', 'Bizepscurl', 'Unterarmstütz']);
  await act(app, 'Unterarmstütz', 'Supersatz trennen');
  assert.deepEqual(await outline(app), START);
  await app.click('Liegestütz: Aktionen');
  await app.click(/^Nach oben/, app.page.getByRole('dialog', { name: 'Liegestütz', exact: true }));
  assert.deepEqual((await outline(app)).slice(2, 6), ['Supersatz', 'Liegestütz', 'Kabelrudern', 'Klimmzug mit Unterstützung']);

  await act(app, 'Bizepscurl', 'Alternative hinzufügen');
  await pick(app, 'Alternative', 'Beinpresse');
  await app.page.getByRole('button', { name: 'oder Beinpresse' }).nth(1).waitFor();
  await act(app, 'Bizepscurl', 'Alternative entfernen');
  await app.click('Beinpresse', app.page.getByRole('dialog', { name: 'Alternative entfernen' }));
  assert.equal(await app.button('oder Beinpresse').count(), 1);

  await act(app, 'Bizepscurl', 'Durch andere Übung ersetzen');
  await pick(app, 'Ersetzen durch', 'Beinpresse');
  await app.page.getByRole('button', { name: 'Beinpresse: Aktionen' }).waitFor();
  assert.equal(await app.button('Bizepscurl: Aktionen').count(), 0);
  await act(app, 'Unterarmstütz', 'Aus Routine entfernen');
  await app.click('Übung hinzufügen');
  await pick(app, 'Übung hinzufügen', 'Bizepscurl');
  await app.page.getByRole('button', { name: 'Bizepscurl: Aktionen' }).waitFor();
  const changed = await outline(app);
  assert.deepEqual(changed.slice(-2), ['Beinpresse', 'Bizepscurl']);
  await app.reload();
  await toRoutine(app, 'Ganzkörper (lang)');
  assert.deepEqual(await outline(app), changed);
});

appTest('routines: add, rename, copy, move, delete; the plan can be renamed', async (app) => {
  const { page } = app;
  await app.seed();
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  const routines = async () => (await app.button(/Min\./).allInnerTexts()).map((t) => t.split('\n')[0]);
  await app.field('Name des Plans').fill('Plan Probe');
  await app.field('Name des Plans').fill(' ');
  await error(app, 'Der Name darf nicht leer sein.');
  await app.field('Name des Plans').blur();
  assert.equal(await app.field('Name des Plans').inputValue(), 'Plan Probe');

  await app.click('Routine hinzufügen');
  await app.field('Name', page.getByRole('dialog', { name: 'Neue Routine' })).fill('Kurz und gut');
  await app.answer('Weiter');
  await pick(app, 'Erste Übung', 'Bizepscurl');
  await app.heading('Kurz und gut').waitFor();
  await page.getByText('3 Sätze · 10–15 Wdh · Pause 1:00').waitFor();
  await app.field('Name der Routine').fill('Arme');
  await app.heading('Arme').waitFor();

  const routineAction = async (action) => {
    await app.click('Routine: Aktionen');
    await app.click(action, page.getByRole('dialog', { name: 'Arme', exact: true }));
  };
  await routineAction(/^Routine kopieren/);
  await page.getByRole('status').filter({ hasText: 'Kopie angelegt' }).waitFor();
  await routineAction(/^Nach oben/);
  await app.click('Plan', app.main());
  assert.deepEqual(await routines(), ['Ganzkörper (lang)', 'Arme', 'Ganzkörper (kurz)', 'Arme (Kopie)']);
  await app.button(/^Arme \d/).click();
  await routineAction(/^Nach unten/);
  await routineAction('Routine löschen');
  const ask = page.getByRole('dialog', { name: '„Arme“ löschen?' });
  assert.ok(await app.button('Löschen', ask).isDisabled());
  await app.answer('Löschen');
  await app.heading('Plan bearbeiten').waitFor();
  await page.getByRole('button', { name: /^Arme \d/ }).waitFor({ state: 'detached' });
  assert.deepEqual(await routines(), ['Ganzkörper (lang)', 'Ganzkörper (kurz)', 'Arme (Kopie)']);
  await app.click('Einstellungen', app.main());
  await page.getByText('Plan Probe', { exact: true }).waitFor();
});

appTest('exercise fields: steppers, typing, choices, and the workout uses them', async (app) => {
  const { page } = app;
  await app.seed();
  await toRoutine(app, 'Ganzkörper (lang)');
  await app.button(/^Bizepscurl \d/).click();
  await app.heading('Bizepscurl').waitFor();
  const value = (label) => app.field(label).inputValue();
  await step(app, 'Arbeitssätze');
  await step(app, 'Aufwärmsätze');
  await step(app, 'Wiederholungen von', 'verringern');
  await step(app, 'Wiederholungen bis');
  await step(app, 'Pause (Sekunden)');
  await step(app, 'Gewichtsschritt (kg)');
  assert.deepEqual(await Promise.all(['Arbeitssätze', 'Aufwärmsätze', 'Wiederholungen von', 'Wiederholungen bis',
    'Pause (Sekunden)', 'Gewichtsschritt (kg)'].map(value)), ['4', '1', '9', '16', '75', '2']);
  await app.field('Gewichtsschritt (kg)').fill('1,5');

  await app.unfold('Mehr');
  await app.field('Name').fill('Curl stehend');
  await app.heading('Curl stehend').waitFor();
  await app.field('Name').fill('kniebeuge');
  await error(app, 'Diesen Namen gibt es schon.');
  await app.field('Name').blur();
  assert.equal(await value('Name'), 'Curl stehend');
  await app.field('Startgewicht (kg)').fill('7,5');
  await app.click('Alle Sätze zusammen steigern');
  await app.field('Notiz').fill('Ellbogen am Körper');
  await app.click('Mit Unterstützung');
  await app.field('Start-Unterstützung (kg)').waitFor();
  await app.click('Gewicht');
  await app.click('Sekunden');
  assert.deepEqual([await value('Sekunden von'), await value('Sekunden bis')], ['30', '60']);
  await app.click('Wiederholungen');
  assert.deepEqual([await value('Wiederholungen von'), await value('Wiederholungen bis')], ['8', '12']);

  await app.click('Ganzkörper (lang)', app.main());
  await page.getByText('4 Sätze · 8–12 Wdh · Pause 1:15').waitFor();
  await app.reload();
  await app.tab('Training');
  await app.start('Ganzkörper (lang)');
  await app.show('Curl stehend');
  assert.equal(await app.field('Notiz', app.exercise('Curl stehend')).inputValue(), 'Ellbogen am Körper');
  assert.deepEqual((await app.sets('Curl stehend')).map((s) => s.split(', Ziel')[0]),
    ['Aufwärmsatz: 4,5 kg × 5', 'Satz 1: 7,5 kg × 8', 'Satz 2: 7,5 kg × 8', 'Satz 3: 7,5 kg × 8', 'Satz 4: 7,5 kg × 8']);
});

appTest('invalid numbers are explained and keep the old value; steppers stop at the limits', async (app) => {
  await app.seed();
  await toRoutine(app, 'Ganzkörper (lang)');
  await app.button(/^Kniebeuge \d/).click();
  const field = app.field('Arbeitssätze');
  for (const bad of ['0', '21', '2,5', 'drei', '']) {
    await field.fill(bad);
    await error(app, 'Bitte eine ganze Zahl von 1 bis 20 eingeben.');
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
  }
  await field.blur();
  assert.equal(await field.inputValue(), '3');
  await field.fill('20');
  await disabled(app, 'Arbeitssätze erhöhen');
  await field.fill('1');
  await disabled(app, 'Arbeitssätze verringern');
  await app.field('Aufwärmsätze').fill('0');
  await disabled(app, 'Aufwärmsätze verringern');
  await app.field('Aufwärmsätze').fill('6');
  await error(app, 'Bitte eine ganze Zahl von 0 bis 5 eingeben.');
  await app.field('Aufwärmsätze').fill('5');
  await disabled(app, 'Aufwärmsätze erhöhen');
  // „von“ cannot pass „bis“.
  await app.field('Wiederholungen von').fill('11');
  await error(app, 'Bitte eine ganze Zahl von 1 bis 10 eingeben.');
  await app.field('Wiederholungen von').fill('10');
  await disabled(app, 'Wiederholungen von erhöhen');
  await disabled(app, 'Wiederholungen bis verringern');
  await app.field('Pause (Sekunden)').fill('3601');
  await error(app, 'Bitte eine ganze Zahl von 0 bis 3600 eingeben.');
  await app.field('Gewichtsschritt (kg)').fill('0');
  await error(app, 'Bitte eine Zahl von 0,01 bis 500 eingeben.');
});

appTest('weight lists, sets per routine, fixed kind with history and removing an exercise', async (app) => {
  const { page } = app;
  await app.seed({ sessions: [training({ id: 'e1', date: daysAgo(3), done: { 'demo-kniebeuge': [[30, 8]] } })] });
  await toRoutine(app, 'Ganzkörper (lang)');
  await app.button(/^Kabelrudern \d/).click();
  await page.getByText('Vorhandene Gewichte (kg): 10 · 12,5 · 15 · 20 · 25 · 30').waitFor();
  await app.click('Durch festen Gewichtsschritt ersetzen');
  assert.equal(await app.field('Gewichtsschritt (kg)').inputValue(), '2,5');
  await page.getByText('Gilt in allen Routinen').waitFor();
  await step(app, 'Sätze in dieser Routine', 'verringern');
  assert.equal(await app.field('Sätze in dieser Routine').inputValue(), '2');
  await app.click('Ganzkörper (lang)', app.main());
  await page.getByRole('button', { name: /^Kabelrudern 2 Sätze/ }).waitFor();
  await app.click('Plan', app.main());
  await app.button(/^Ganzkörper \(kurz\)/).click();
  await page.getByRole('button', { name: /^Kabelrudern 2 Sätze/ }).waitFor();

  await app.button(/^Kniebeuge \d/).click();
  await app.unfold('Mehr');
  await page.getByText('Gewichtsart und Zählweise sind fest').waitFor();
  for (const name of ['Körpergewicht', 'Mit Unterstützung', 'Sekunden']) await disabled(app, name);
  assert.equal(await app.button('Aus dem Plan entfernen').count(), 0, 'it is used in routines');

  await app.click('Ganzkörper (kurz)', app.main());
  await app.click('Plan', app.main());
  await app.button(/^Ganzkörper \(lang\)/).click();
  await act(app, 'Bizepscurl', 'Aus Routine entfernen');
  await app.click('Plan', app.main());
  await app.unfold('Alle Übungen im Plan (7)');
  await app.button(/^Bizepscurl nicht verwendet/).click();
  await app.click('Aus dem Plan entfernen');
  await page.getByRole('dialog', { name: '„Bizepscurl“ entfernen?' }).waitFor();
  await app.answer('Entfernen');
  await page.getByText('Alle Übungen im Plan (6)').waitFor();
});

appTest('a plan at its limits offers nothing more', async (app) => {
  const exercises = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, name: `Probe ${i}`, range: [8, 12], sets: 1 }));
  const block = { slots: [{ exerciseId: 'x0', alternatives: exercises.slice(1, 11).map((e) => e.id) }] };
  const routines = Array.from({ length: 50 }, (_, i) => (
    { id: `r${i}`, name: `R${i}`, blocks: i ? [{ slots: [{ exerciseId: 'x0' }] }] : Array(50).fill(block) }));
  await app.seed({ plan: { schemaVersion: 1, name: 'Voll', exercises, routines } });
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await disabled(app, 'Routine hinzufügen');
  await app.button(/^R0 /).click();
  await disabled(app, 'Übung hinzufügen');
  await app.button('Probe 0: Aktionen').first().click();
  assert.ok(await app.button('Alternative hinzufügen').isDisabled());
  await app.click('Abbrechen');
  await app.click('Routine: Aktionen');
  assert.ok(await app.button(/^Routine kopieren/).isDisabled());
});

appTest('an own plan from scratch, and the editor is locked during a workout', async (app) => {
  const { page } = app;
  await app.click('Eigenen Plan erstellen');
  const first = page.getByRole('dialog', { name: 'Erste Übung' });
  await app.click('Neue Übung anlegen', first);
  const create = page.getByRole('dialog', { name: 'Neue Übung' });
  await app.click('Zurück', create);
  await app.click('Neue Übung anlegen', first);
  await app.field('Name', create).fill('Testzug');
  await app.click('Anlegen', create);
  await app.heading('Plan bearbeiten').waitFor();
  assert.equal(await app.field('Name des Plans').inputValue(), 'Mein Plan');
  await page.getByRole('button', { name: /^Training 1 Übung · ca\. \d+ Min\./ }).waitFor();
  await app.tab('Training');
  await app.start();
  assert.equal((await app.sets('Testzug')).length, 3);
  await app.tab('Einstellungen');
  await disabled(app, 'Plan bearbeiten');
});
