// The RIR asked for after a tick, once the workout has given it for its first two work sets.
import assert from 'node:assert/strict';
import { appTest, daysAgo, IPHONE, onBoth, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const PUSH = 'Liegestütz';
const ROW = 'Kabelrudern';

const lastWeek = () => training({
  id: 'week-before',
  date: daysAgo(7),
  bodyweight: 80,
  done: { 'demo-kniebeuge': [[30, 9, 1], [30, 8, 0]], 'demo-rudern': [[15, 12], [15, 9]], 'demo-liegestuetz': [[0, 12]] },
});

async function start(app, routine = 'Ganzkörper (lang)') {
  await app.seed({ sessions: [lastWeek()] });
  await app.start(routine);
}

// The page ignores a tap right after a question appears or goes.
const pause = () => new Promise((done) => setTimeout(done, 450));
const question = (app) => app.page.getByRole('group', { name: /^RIR für / });
const asked = (app) => question(app).evaluateAll((list) => list.map((el) => el.getAttribute('aria-label')));
const chip = async (app, value) => {
  await pause();
  await question(app).getByRole('button', { name: `RIR ${value}`, exact: true }).click();
  await pause();
};
const tick = async (app, exercise, set) => {
  await pause();
  await app.check(exercise, set);
};
/** Ticks a set with its RIR entered in the opened set. */
const give = async (app, exercise, set, rir) => {
  await pause();
  await app.show(exercise);
  await app.set(exercise, set).click();
  await app.exercise(exercise).getByRole('button', { name: `RIR ${rir}`, exact: true }).click();
  await app.check(exercise, set);
};
const two = async (app) => {
  await give(app, KNEE, 'Satz 1', '1');
  await give(app, KNEE, 'Satz 2', '0');
};
/** Whether the next set lies between the header and the question. */
const nextInView = async (app) => {
  await new Promise((done) => setTimeout(done, 900));
  return app.page.evaluate(() => {
    const set = document.querySelector('.set.next').getBoundingClientRect();
    const top = document.querySelector('.workout-head').getBoundingClientRect().bottom;
    const bars = [...document.querySelectorAll('#bottom > :not([hidden]):not(#toast)')].map((el) => el.getBoundingClientRect().top);
    return set.top >= top - 1 && set.bottom <= Math.min(...bars) + 1;
  });
};

onBoth('after two sets with a RIR the next tick asks for it; the answer lands in that set', async (app) => {
  await start(app);
  await two(app);
  assert.equal(await question(app).count(), 0, 'not for sets that have one');
  await tick(app, 'Klimmzug mit Unterstützung', 'Satz 1');
  assert.deepEqual(await asked(app), ['RIR für Satz 1, Klimmzug mit Unterstützung']);
  for (const button of await question(app).getByRole('button').all()) {
    const { width, height } = await button.boundingBox();
    assert.ok(width >= 44 && height >= 44, `${width} x ${height}`);
  }
  await chip(app, '1');
  await question(app).waitFor({ state: 'detached' }).catch(() => {});
  assert.equal(await question(app).count(), 0);
  assert.match((await app.sets('Klimmzug mit Unterstützung')).find((s) => s.startsWith('Satz 1')), /@ 1 RIR/);
  // It goes on for the whole workout, not for warm-ups.
  await tick(app, KNEE, 'Aufwärmsatz');
  assert.equal(await question(app).count(), 0);
});

appTest('without a RIR on both of the first two sets nothing is asked', async (app) => {
  await start(app);
  await give(app, KNEE, 'Satz 1', '1');
  await tick(app, KNEE, 'Satz 2');
  await tick(app, 'Klimmzug mit Unterstützung', 'Satz 1');
  assert.equal(await question(app).count(), 0);
});

appTest('dismissed, it asks again at the next tick; unticking and the opened set take the question away', async (app) => {
  await start(app);
  await two(app);
  await tick(app, KNEE, 'Satz 3');
  assert.deepEqual(await asked(app), [`RIR für Satz 3, ${KNEE}`]);
  await pause();
  await app.click('Ohne RIR weiter');
  assert.equal(await question(app).count(), 0);
  await tick(app, 'Klimmzug mit Unterstützung', 'Satz 1');
  assert.equal(await question(app).count(), 1);
  await pause();
  await app.click('Satz 1 wieder öffnen', app.exercise('Klimmzug mit Unterstützung'));
  assert.equal(await question(app).count(), 0);
  await tick(app, 'Klimmzug mit Unterstützung', 'Satz 1');
  await pause();
  await app.set('Klimmzug mit Unterstützung', 'Satz 1').click();
  await app.exercise('Klimmzug mit Unterstützung').getByRole('button', { name: 'RIR 2+', exact: true }).click();
  assert.equal(await question(app).count(), 0);
});

appTest('the last set of an exercise: the block folds, the answer still lands in that set', async (app) => {
  await start(app, 'Ganzkörper (kurz)');
  await give(app, KNEE, 'Satz 1', '1');
  await tick(app, KNEE, 'Satz 2');
  await give(app, ROW, 'Satz 1', '1');
  assert.equal(await question(app).count(), 0, 'the second set has none');
  await app.show(KNEE);
  await app.set(KNEE, 'Satz 2').click();
  await app.exercise(KNEE).getByRole('button', { name: 'RIR 0', exact: true }).click();
  await tick(app, PUSH, 'Satz 1');
  await tick(app, ROW, 'Satz 2');
  await tick(app, PUSH, 'Satz 2');
  assert.equal(await app.button(/^Liegestütz aufklappen/).count(), 1, 'the superset has folded');
  assert.deepEqual(await asked(app), [`RIR für Satz 2, ${PUSH}`]);
  await chip(app, '2+');
  assert.match((await app.sets(PUSH)).find((s) => s.startsWith('Satz 2')), /@ 2\+ RIR/);
});

appTest('the question is kept over another tab; after a reload the workout still asks', async (app) => {
  await start(app);
  await two(app);
  await tick(app, KNEE, 'Satz 3');
  await app.tab('Verlauf');
  assert.equal(await question(app).count(), 0);
  await app.tab('Training');
  assert.deepEqual(await asked(app), [`RIR für Satz 3, ${KNEE}`]);
  await app.reload();
  await tick(app, 'Klimmzug mit Unterstützung', 'Satz 1');
  assert.equal(await question(app).count(), 1);
});

appTest('iPhone: the question is there when the app is left for the timer', { device: IPHONE }, async (app) => {
  await start(app);
  await two(app);
  await pause();
  await app.show('Klimmzug mit Unterstützung'); // the last set of the squats would start no rest
  await pause();
  const seen = await app.button('Satz 1 abhaken', app.exercise('Klimmzug mit Unterstützung')).evaluate((button) => {
    const before = window.__test.navigations.length;
    button.click();
    return [window.__test.navigations.length - before, document.getElementById('ask').hidden];
  });
  assert.deepEqual(seen, [1, false]);
  await app.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await question(app).count(), 1);
});

appTest('answering does not move the page, not even at its end', async (app) => {
  await start(app, 'Ganzkörper (kurz)');
  await two(app);
  await tick(app, PUSH, 'Satz 1');
  await new Promise((done) => setTimeout(done, 900));
  await app.main().evaluate((main) => { main.scrollTop = main.scrollHeight; });
  const top = await app.scrollTop();
  await chip(app, '1');
  await new Promise((done) => setTimeout(done, 600));
  assert.equal(await app.scrollTop(), top);
});

for (const [width, height] of [[390, 844], [320, 568]]) {
  appTest(`the next set stays above the question and the rest timer at ${width} x ${height}`, async (app) => {
    await app.page.setViewportSize({ width, height });
    await start(app);
    await two(app);
    for (const [exercise, set] of [[KNEE, 'Satz 3'], ['Klimmzug mit Unterstützung', 'Satz 1'], ['Klimmzug mit Unterstützung', 'Satz 2']]) {
      await tick(app, exercise, set);
      assert.equal(await question(app).count(), 1);
      assert.ok(await nextInView(app), `after ${exercise} ${set}`);
    }
  });
}

appTest('the label and the chips share one line on a narrow phone with a large font', async (app) => {
  await app.page.setViewportSize({ width: 320, height: 640 });
  await start(app);
  await two(app);
  await tick(app, KNEE, 'Satz 3');
  await app.page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  await pause();
  assert.ok(await question(app).locator('span').first().evaluate((el) => el.scrollWidth <= el.clientWidth), 'not cut');
  for (const name of ['RIR 0', 'RIR 1', 'RIR 2+']) {
    const { width, height } = await question(app).getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(width >= 48 && height >= 48, `${name}: ${width} x ${height}`);
  }
});
