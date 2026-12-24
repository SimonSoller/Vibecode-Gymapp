// What the running workout suggests: the first time, after the sets done today and after a break.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const SHORT = 'Ganzkörper (kurz)'; // two work sets of squats, range 6–10, steps of 2,5 kg

const open = (app, set) => app.set(KNEE, set).click();
const field = (app, name) => app.field(name, app.exercise(KNEE));
const reopen = (app, set) => app.click(`${set} wieder öffnen`, app.exercise(KNEE));
const workSets = async (app) => (await app.sets(KNEE)).filter((s) => s.startsWith('Satz'));
const squats = (days, sets) => training({ id: 'before', date: daysAgo(days), done: { 'demo-kniebeuge': sets } });

async function start(app, sessions = [], plan = demoPlan()) {
  await app.seed({ plan, sessions });
  await app.start(SHORT);
}

appTest('the first time: the weight is estimated, the next set gets a computed one', async (app) => {
  const plan = demoPlan();
  plan.exercises.find((e) => e.name === KNEE).startWeight = 0;
  await start(app, [], plan);
  assert.deepEqual(await workSets(app), [
    'Satz 1: - × 6, Ziel RIR 0–1, Erstes Mal: Gewicht schätzen',
    'Satz 2: - × 6, Ziel RIR 0',
  ]);
  await open(app, 'Satz 1');
  await app.exercise(KNEE).getByText('Ziel 6–10 Wdh · weiter bis RIR 0–1').waitFor();
  await field(app, 'Gewicht (kg)').fill('20');
  await field(app, 'Wiederholungen').fill('12');
  const buttons = app.button(/^Vorschlag übernehmen/);
  assert.equal(await buttons.count(), 0, 'no weight is not a suggestion');
  await open(app, 'Satz 1');
  assert.deepEqual(await workSets(app), ['Satz 1: 20 kg × 12, Ziel RIR 0–1', 'Satz 2: 20 kg × 6, Ziel RIR 0']);

  await app.check(KNEE, 'Satz 1');
  assert.equal((await workSets(app))[1], 'Satz 2: 20 kg × 6, Ziel RIR 0, Vorschlag: 22,5 kg × 7');
  await open(app, 'Satz 2');
  const suggestion = app.button(/^Vorschlag übernehmen: 22,5 kg × 7/);
  assert.match(await suggestion.textContent(), /Passend zu deinem letzten Satz/);
  await suggestion.click();
  assert.equal(await field(app, 'Gewicht (kg)').inputValue(), '22,5');
  assert.equal(await field(app, 'Wiederholungen').inputValue(), '7');
});

appTest('a weak first set changes the next suggestion, a normal one does not, undoing takes it back', async (app) => {
  await start(app, [squats(7, [[30, 8], [30, 8]])]);
  const planned = 'Satz 2: 30 kg × 8, Ziel RIR 0, Vorschlag: 30 kg × 9';
  assert.equal((await workSets(app))[1], planned);

  await app.check(KNEE, 'Satz 1');
  assert.equal((await workSets(app))[1], planned, 'as strong as last time');

  // Correcting a done set counts, and typed values of open sets stay.
  await open(app, 'Satz 2');
  await field(app, 'Wiederholungen').fill('11');
  await open(app, 'Satz 1');
  await field(app, 'Wiederholungen').fill('3');
  await open(app, 'Satz 1');
  assert.equal((await workSets(app))[1], 'Satz 2: 30 kg × 11, Ziel RIR 0, Vorschlag: 27,5 kg × 6');
  // Six reps with two in reserve are as good as last time again.
  await open(app, 'Satz 1');
  await field(app, 'Wiederholungen').fill('6');
  await app.click('RIR 2+', app.exercise(KNEE));
  await open(app, 'Satz 1');
  assert.equal((await workSets(app))[1], 'Satz 2: 30 kg × 11, Ziel RIR 0, Vorher: 30 kg × 8');
  await open(app, 'Satz 1');
  await app.click('RIR 2+', app.exercise(KNEE));
  await open(app, 'Satz 1');
  assert.equal((await workSets(app))[1], 'Satz 2: 30 kg × 11, Ziel RIR 0, Vorschlag: 30 kg × 6');

  await reopen(app, 'Satz 1');
  assert.equal((await workSets(app))[1], 'Satz 2: 30 kg × 11, Ziel RIR 0, Vorher: 30 kg × 8');
  await open(app, 'Satz 2');
  await app.button(/^Vorschlag übernehmen: 30 kg × 9/).waitFor();
});

appTest('after a break a line says why the suggestion repeats or eases off', async (app) => {
  await start(app, [squats(40, [[30, 8], [30, 8]])]);
  const line = app.exercise(KNEE).getByText('Zuletzt vor 40 Tagen: erst einmal wiederholen');
  await line.waitFor();
  assert.deepEqual(await workSets(app), ['Satz 1: 30 kg × 8, Ziel RIR 0–1', 'Satz 2: 30 kg × 8, Ziel RIR 0']);
  await app.check(KNEE, 'Satz 1');
  await app.check(KNEE, 'Satz 2');
  await line.waitFor({ state: 'detached' });
  await reopen(app, 'Satz 2');
  await line.waitFor();
});

for (const [days, ago] of [[59, '59 Tagen'], [95, '3 Monaten']]) {
  appTest(`after ${days} days the workout starts lighter`, async (app) => {
    await start(app, [squats(days, [[30, 8], [30, 8]])]);
    await app.exercise(KNEE).getByText(`Zuletzt vor ${ago}: leichter anfangen`).waitFor();
    assert.equal((await workSets(app))[0], 'Satz 1: 30 kg × 8, Ziel RIR 0–1, Vorschlag: 27,5 kg × 7');
    await open(app, 'Satz 1');
    assert.match(await app.button(/^Vorschlag übernehmen/).textContent(), /Nach langer Pause leichter anfangen/);
  });
}
