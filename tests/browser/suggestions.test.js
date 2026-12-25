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
  await open(app, 'Satz 2');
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

for (const width of [390, 320]) {
  appTest(`the suggestion button keeps its place, so nothing below it moves (${width} px)`, async (app) => {
    const { page } = app;
    await page.setViewportSize({ width, height: 844 });
    // After a week Satz 1 is offered one repetition more; its warm-up equals its suggestion from the start.
    await start(app, [squats(7, [[30, 8], [30, 8]])]);
    const knee = app.exercise(KNEE);
    const suggestion = app.button(/^(Vorschlag übernehmen|Übernommen): /, knee);
    const taken = app.button(/^Übernommen: /, knee);
    const offered = app.button(/^Vorschlag übernehmen: /, knee);
    const plus = ['Gewicht (kg) erhöhen', 'Wiederholungen erhöhen'].map((name) => app.button(name, knee));
    const places = async () => {
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      return Promise.all([suggestion, ...plus].map((button) => button.boundingBox()));
    };
    const unmoved = async (before, message) => {
      (await places()).forEach((box, i) => {
        for (const side of ['x', 'y', 'width', 'height']) {
          assert.ok(Math.abs(box[side] - before[i][side]) < 1, `${message}: ${side} of button ${i} ${before[i][side]} → ${box[side]}`);
        }
      });
    };
    const centre = () => plus[0].evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const plusMinus = async (before) => {
      for (const field of ['Gewicht (kg)', 'Wiederholungen']) {
        await app.click(`${field} erhöhen`, knee);
        assert.ok(await offered.isEnabled());
        await unmoved(before, `${field} raised`);
        await app.click(`${field} verringern`, knee);
        await unmoved(before, `${field} lowered again`);
      }
    };

    await open(app, 'Satz 1');
    await centre();
    assert.ok(await offered.isEnabled());
    const before = await places();
    await app.click('Wiederholungen erhöhen', knee);
    assert.ok(await taken.isDisabled());
    assert.equal((await taken.textContent()).startsWith('Übernommen: 30 kg × 9'), true);
    assert.match(await taken.textContent(), /Eine Wiederholung mehr/);
    await unmoved(before, 'suggestion taken');
    await plusMinus(before);
    assert.ok(await taken.isDisabled(), 'back at the suggestion');

    await app.button(/^Aufwärmsatz ändern/, knee).first().click();
    await centre();
    assert.ok(await taken.isDisabled(), 'equal from the start');
    const warmup = await places();
    await plusMinus(warmup);
    assert.ok(await taken.isDisabled());
  });
}

// How the label of the button breaks: the lines of its value and of the words before it, and whether all fits.
const labelLines = (button) => button.evaluate((el) => {
  const text = el.querySelector('.suggestion-text');
  // One rectangle per piece of text, several of them on one line.
  const lines = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    let count = 0;
    let bottom = -Infinity;
    for (const r of [...range.getClientRects()].sort((x, y) => x.top - y.top)) {
      if ((r.top + r.bottom) / 2 <= bottom) continue;
      count += 1;
      bottom = r.bottom;
    }
    return count;
  };
  const box = el.getBoundingClientRect();
  const inside = [...text.querySelectorAll('*'), text].every((node) => {
    const r = node.getBoundingClientRect();
    return r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
  });
  return { all: lines(text), value: lines(text.lastChild), inside: inside && el.scrollWidth <= el.clientWidth };
});

for (const width of [390, 375, 320]) {
  appTest(`a long value in the suggestion button is not broken apart (${width} px)`, async (app) => {
    await app.page.setViewportSize({ width, height: 844 });
    const plan = demoPlan();
    plan.exercises.find((e) => e.name === KNEE).range = [8, 15];
    await start(app, [squats(7, [[140, 11], [140, 11]])], plan);
    await open(app, 'Satz 1');
    const offered = app.button(/^Vorschlag übernehmen: 140 kg × 12/, app.exercise(KNEE));
    const check = async (button) => {
      const { all, value, inside } = await labelLines(button);
      assert.equal(value, 1, 'the value on one line');
      assert.ok(inside, 'nothing sticks out');
      if (width === 390) assert.equal(all, 1, 'all on one line');
    };
    await check(offered);
    const before = await offered.boundingBox();
    await offered.click();
    await open(app, 'Satz 1');
    const taken = app.button(/^Übernommen: 140 kg × 12/, app.exercise(KNEE));
    await check(taken);
    assert.ok(Math.abs((await taken.boundingBox()).height - before.height) < 1);
  });
}
