// The AI summary sent with the last tick: when it asks, and what becomes of an early request. The parts all
// tests of the summary share are in ai-helpers.js.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, training } from './helpers.js';
import {
  appear, card, eventually, expectRefusals, google, HELIUM, hide, look, old, POINTS, shown, stored, takenOff, toggle, turnOn, until, WORKING,
} from './ai-helpers.js';

// ---------- Sent with the last tick ----------

/** A routine of one exercise with three work sets, running, with the AI on. */
async function solo(app, options) {
  const fake = await google(app, options);
  const plan = demoPlan();
  plan.routines = [{ id: 'solo', name: 'Solo', blocks: [{ slots: [{ exerciseId: 'demo-kniebeuge', alternatives: [] }] }] }];
  Object.assign(plan.exercises.find((e) => e.id === 'demo-kniebeuge'), { warmup: 0, sets: 3 });
  await app.seed({ plan });
  await turnOn(app);
  await app.start('Solo');
  return fake;
}
// The page ignores a tap right after the question for a RIR appears or goes.
const pause = () => new Promise((done) => { setTimeout(done, 450); });
const tick = async (app, n) => {
  await pause();
  await app.check('Kniebeuge', `Satz ${n}`);
};
const untick = async (app, n) => {
  await pause();
  await app.show('Kniebeuge');
  await app.click(`Satz ${n} wieder öffnen`, app.exercise('Kniebeuge'));
};
const all = async (app) => {
  for (const n of [1, 2, 3]) await tick(app, n);
};
const finish = async (app, ask = false) => {
  await pause();
  await app.click('Beenden');
  if (ask) await app.answer('Beenden');
  await app.heading('Solo').waitFor();
};
const asked = (fake) => fake.posts().length;
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

appTest('the last tick asks, ten seconds later; its answer is there right after „Beenden“', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  await all(app);
  await app.page.clock.fastForward(8000);
  await sleep(300);
  assert.equal(asked(fake), 0, 'not yet');
  await app.page.clock.fastForward(3000);
  await eventually(() => asked(fake) === 1, 'sent');
  await until(app, () => fake.calls.includes('delete 1'), 'answered');
  assert.equal(await card(app).count(), 0, 'nothing of it shows in the running workout');
  await finish(app);
  for (const text of Object.values(POINTS)) await card(app).getByText(text).waitFor();
  await look(app);
  assert.equal(asked(fake), 1);
  assert.deepEqual((await stored(app)).jobs, {});
});

appTest('the answered RIR sends at once', async (app) => {
  const fake = await solo(app);
  for (const n of [1, 2]) {
    await pause();
    await app.show('Kniebeuge');
    await app.set('Kniebeuge', `Satz ${n}`).click();
    await app.exercise('Kniebeuge').getByRole('button', { name: 'RIR 1', exact: true }).click();
    await app.check('Kniebeuge', `Satz ${n}`);
  }
  await tick(app, 3);
  const question = app.page.getByRole('group', { name: /^RIR für / });
  await question.waitFor();
  await sleep(300);
  assert.equal(asked(fake), 0);
  await pause();
  await question.getByRole('button', { name: 'RIR 0', exact: true }).click();
  await eventually(() => asked(fake) === 1, 'sent');
  await finish(app);
  await shown(app);
  assert.equal(asked(fake), 1, 'the text is the same');
});

appTest('a locked phone sends at once; finished while Google works, the job goes to the training', async (app) => {
  const fake = await solo(app);
  const release = fake.hold();
  await all(app);
  await hide(app);
  await eventually(() => asked(fake) === 1, 'sent');
  await app.reload();
  await app.tab('Training');
  await finish(app);
  await card(app).getByText(WORKING).waitFor();
  release();
  await shown(app);
  assert.equal(asked(fake), 1);
});

appTest('a tick taken back before it is sent sends nothing', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  await all(app);
  await untick(app, 3);
  await app.page.clock.fastForward(20000);
  await hide(app);
  await sleep(300);
  assert.equal(asked(fake), 0);
});

appTest('changed after sending, the old request is dropped and one new one made', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  fake.hold();
  await all(app);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 1, 'sent');
  await sleep(200);
  await untick(app, 3);
  await tick(app, 3);
  await untick(app, 3);
  await app.page.clock.fastForward(20000);
  await sleep(300);
  assert.equal(asked(fake), 1, 'changes in between ask nothing');
  fake.held = false;
  await finish(app, true);
  await shown(app);
  assert.equal(asked(fake), 2);
  assert.ok(fake.calls.includes('delete 1'));
  assert.notEqual(fake.prompts[0], fake.prompts[1]);
});

appTest('a discarded workout takes its request off Google; switched off nothing is sent', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  fake.hold();
  await all(app);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 1, 'sent');
  await sleep(200);
  for (const n of [3, 2, 1]) await untick(app, n);
  await pause();
  await app.click('Beenden');
  await app.answer('Verwerfen');
  await takenOff(fake);
  assert.deepEqual((await stored(app)).jobs, {});
  await app.tab('Einstellungen');
  await toggle(app).click();
  await app.tab('Training');
  const made = fake.calls.length;
  await app.start('Solo');
  await all(app);
  await app.page.clock.fastForward(20000);
  await hide(app);
  await sleep(300);
  assert.equal(fake.calls.length, made);
});

/** The two first sets with a RIR, so that the last tick is followed by the question for it. */
async function untilQuestion(app) {
  for (const n of [1, 2]) {
    await pause();
    await app.show('Kniebeuge');
    await app.set('Kniebeuge', `Satz ${n}`).click();
    await app.exercise('Kniebeuge').getByRole('button', { name: 'RIR 1', exact: true }).click();
    await app.check('Kniebeuge', `Satz ${n}`);
  }
  await tick(app, 3);
  const question = app.page.getByRole('group', { name: /^RIR für / });
  await question.waitFor();
  return question;
}

appTest('the open question for the RIR holds the request back, for a minute at most', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  const question = await untilQuestion(app);
  await app.page.clock.fastForward(30000);
  await sleep(300);
  assert.equal(asked(fake), 0);
  await question.getByRole('button', { name: 'RIR 0', exact: true }).click();
  await eventually(() => asked(fake) === 1, 'sent with the answer');
  await finish(app);
  await shown(app);
  assert.equal(asked(fake), 1);
});

appTest('a question left open is given up on after a minute', { clock: 'install' }, async (app) => {
  const fake = await solo(app);
  await untilQuestion(app);
  await app.page.clock.fastForward(50000);
  await sleep(300);
  assert.equal(asked(fake), 0);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 1, 'sent');
});

appTest('only the first request of an early job is kept alive', async (app) => {
  const fake = await solo(app, { plan: (n) => (n === 0 ? { failed: 'UNAVAILABLE' } : null) });
  await app.page.evaluate(() => {
    const real = window.fetch;
    window.kept = [];
    window.fetch = (url, init) => {
      if (init.method === 'POST' && url.endsWith('/interactions')) window.kept.push(!!init.keepalive);
      return real(url, init);
    };
  });
  await all(app);
  await hide(app);
  await eventually(() => asked(fake) === 1, 'sent');
  await appear(app);
  await until(app, () => asked(fake) === 2, 'the stand-in');
  assert.deepEqual(await app.page.evaluate(() => window.kept), [true, false]);
});

appTest('an answer that is waited for while another is looked at ends the early job', { clock: 'install' }, async (app) => {
  const fake = await solo(app, { plan: (n) => (n === 0 ? { status: 400 } : { pending: true }) });
  fake.generateStatus = 503; // overloaded at first: the stand-in is asked, and the model again after a minute
  await all(app);
  await app.page.clock.fastForward(11000);
  await eventually(() => asked(fake) === 2, 'the stand-in');
  await sleep(300);
  delete fake.generateStatus;
  const release = fake.hold();
  await app.page.clock.fastForward(61000);
  await eventually(() => fake.calls.filter((c) => c === `generate ${HELIUM}`).length === 2, 'waited for');
  await sleep(200);
  let open;
  fake.gate = new Promise((done) => { open = done; });
  await look(app);
  await eventually(() => fake.asking === 1, 'looking');
  release();
  await sleep(500);
  open();
  await look(app);
  await sleep(500);
  assert.equal(asked(fake), 2, 'nothing is asked anew');
  await finish(app);
  await shown(app);
  assert.equal(asked(fake), 2);
  expectRefusals(app);
});

// NOW moved by hours.
const hours = (n) => new Date(Date.parse(daysAgo(0)) + n * 3600000);

appTest('a duration corrected by hand never leads to a request', async (app) => {
  const fake = await google(app);
  await turnOn(app);
  // Begun 30 hours ago; with 20 hours it would have ended 10 hours ago.
  const date = hours(-30).toISOString();
  await app.seed({ sessions: [training({ id: 'long', date, done: { 'demo-kniebeuge': [[30, 8, 1]] } })] });
  await app.tab('Verlauf');
  await app.trainings().first().click();
  const field = app.field('Dauer des Trainings (Minuten)');
  await field.fill('1200');
  await field.blur();
  await app.reload(); // the start of the app is when it asks by itself
  await look(app);
  await app.page.waitForTimeout(500);
  assert.deepEqual(fake.calls, []);
});

appTest('a training finished after a forgotten evening is asked for once', async (app) => {
  const fake = await google(app);
  await app.seed();
  await turnOn(app);
  await app.page.clock.setFixedTime(hours(-20));
  await app.start('Ganzkörper (kurz)');
  await app.page.clock.setFixedTime(hours(-19));
  await app.check('Kniebeuge', 'Satz 1');
  await app.page.clock.setFixedTime(hours(0));
  await app.click('Beenden');
  await app.click(/^Nach dem letzten Satz/, app.page.getByRole('dialog', { name: 'Wann warst du fertig?' }));
  await app.button('Training löschen').waitFor();
  await shown(app);
  await app.reload();
  await look(app);
  await app.page.waitForTimeout(500);
  assert.deepEqual(fake.posts(), [HELIUM]);
});
