// The weight step, changed in the running workout.
import assert from 'node:assert/strict';
import { validatePlan } from '../../formats.js';
import { createSession } from '../../logic.js';
import { appTest, backupFile, daysAgo, demoPlan, NOW, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const ROW = 'Kabelrudern';
const SHORT = 'Ganzkörper (kurz)';
const squats = () => training({ id: 'before', date: daysAgo(7), done: { 'demo-kniebeuge': [[30, 10, 2], [30, 10, 2]] } });

async function start(app, { plan = demoPlan(), sessions = [squats()] } = {}) {
  await app.seed({ plan, sessions });
  await app.start(SHORT);
}

const open = (app, set, name = KNEE) => app.set(name, set).click();
const line = (app, name = KNEE) => app.button(/^(Gewichtsschritt|Feste Gewichte)/, app.exercise(name));
const weight = (app, name = KNEE) => app.field('Gewicht (kg)', app.exercise(name));
const plus = (app, name = KNEE) => app.click('Gewicht (kg) erhöhen', app.exercise(name));
const sheet = (app) => app.page.getByRole('dialog', { name: 'Gewichtsschritt', exact: true });
const workSets = async (app, name = KNEE) => (await app.sets(name)).filter((s) => s.startsWith('Satz'));
const suggestion = (app) => app.button(/^Vorschlag übernehmen/, app.exercise(KNEE)).textContent();
const toast = (app) => app.page.getByRole('status').filter({ hasText: 'Gewichtsschritt' });

async function choose(app, label, name = KNEE) {
  await line(app, name).click();
  await app.click(label, sheet(app));
  await sheet(app).waitFor({ state: 'detached' });
}

async function planStep(app, exercise = KNEE) {
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.unfold(/^Alle Übungen im Plan/);
  await app.button(new RegExp(`^${exercise} in `)).click();
  return app.field('Gewichtsschritt (kg)').inputValue();
}

appTest('a new step counts at once for − and + and the suggestion; ticked and typed values stay', async (app) => {
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await open(app, 'Satz 2');
  await app.field('Wiederholungen', app.exercise(KNEE)).fill('7');
  assert.match(await suggestion(app), /32,5 kg/);
  const before = await workSets(app);
  assert.equal(await line(app).getAttribute('aria-label'), 'Gewichtsschritt 2,5 kg ändern');
  assert.equal(await line(app).textContent(), 'Schritt 2,5 ›');

  await line(app).click();
  await sheet(app).getByText(`${KNEE}: So weit gehen − und +, und so steigert der Vorschlag. Gilt in allen Routinen.`).waitFor();
  assert.deepEqual(await sheet(app).getByRole('button', { pressed: true }).allTextContents(), ['2,5 kg']);
  const top = await app.scrollTop();
  await app.click('5 kg', sheet(app));
  await toast(app).waitFor();
  assert.equal(await app.scrollTop(), top);
  assert.equal(await line(app).textContent(), 'Schritt 5 ›');
  assert.ok(await line(app).evaluate((el) => el === document.activeElement), 'focus is back on the line');
  assert.match(await suggestion(app), /35 kg/);
  assert.equal(await weight(app).inputValue(), '30');
  assert.equal(await app.field('Wiederholungen', app.exercise(KNEE)).inputValue(), '7');
  const after = await workSets(app);
  assert.equal(after[0], before[0], 'the ticked set');
  assert.equal(after.length, before.length);
  await plus(app);
  assert.equal(await weight(app).inputValue(), '35');

  // A warm-up has the line too, and the plan is changed for good.
  await app.click('Beenden');
  await app.answer('Beenden');
  assert.equal(await planStep(app), '5');
});

appTest('an own value is checked like in the editor', async (app) => {
  await start(app);
  await open(app, 'Aufwärmsatz');
  await line(app).click();
  await app.click('Anderer Wert …', sheet(app));
  const dialog = app.page.getByRole('dialog', { name: 'Anderer Wert', exact: true });
  const field = app.field('Gewichtsschritt (kg)', dialog);
  for (const wrong of ['0', '501', '']) {
    await field.fill(wrong);
    await app.click('Übernehmen', dialog);
    await dialog.getByRole('alert').filter({ hasText: 'Bitte eine Zahl von 0,01 bis 500 eingeben.' }).waitFor();
  }
  await field.fill('1,5');
  await field.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await toast(app).filter({ hasText: 'Gewichtsschritt 1,5 kg' }).waitFor();
  assert.equal(await line(app).textContent(), 'Schritt 1,5 ›');
  await line(app).click();
  assert.deepEqual(await sheet(app).getByRole('button', { pressed: true }).allTextContents(), ['1,5 kg']);
  await app.click('Abbrechen', sheet(app));
  await sheet(app).waitFor({ state: 'detached' });
});

appTest('a step replaces fixed weights, and undo brings them back', async (app) => {
  await start(app);
  await app.show(ROW);
  await open(app, 'Satz 1', ROW);
  assert.equal(await line(app, ROW).textContent(), 'Feste Gewichte ›');
  await line(app, ROW).click();
  await sheet(app).getByText(`${ROW}: Zurzeit gelten feste Gewichte: 10, 12,5, 15 … kg. Ein Schritt ersetzt sie. Gilt in allen Routinen.`).waitFor();
  assert.equal(await sheet(app).getByRole('button', { pressed: true }).count(), 0);
  await app.click('2 kg', sheet(app));
  await plus(app, ROW);
  assert.equal(await weight(app, ROW).inputValue(), '17');

  await line(app, ROW).click();
  await app.click('10 kg', sheet(app));
  await app.click('Rückgängig');
  assert.equal(await line(app, ROW).textContent(), 'Schritt 2 ›', 'only the last change');
  await line(app, ROW).click();
  await app.click('5 kg', sheet(app));
  await app.click('Rückgängig');
  assert.equal(await line(app, ROW).textContent(), 'Schritt 2 ›');
});

appTest('undo puts back the list, the suggestion and the open set', async (app) => {
  await start(app);
  await open(app, 'Satz 1');
  const before = await suggestion(app);
  await choose(app, '5 kg');
  assert.notEqual(await suggestion(app), before);
  await app.click('Rückgängig');
  assert.equal(await suggestion(app), before);
  assert.equal(await line(app).textContent(), 'Schritt 2,5 ›');

  await app.show(ROW);
  await open(app, 'Satz 1', ROW);
  await choose(app, '2 kg', ROW);
  await app.click('Rückgängig');
  assert.equal(await line(app, ROW).textContent(), 'Feste Gewichte ›');
  await plus(app, ROW);
  assert.equal(await weight(app, ROW).inputValue(), '20', 'the next of the list after 15');
});

appTest('the step is still there after closing the app in the middle of the workout', async (app) => {
  await start(app);
  await open(app, 'Satz 1');
  await choose(app, '5 kg');
  await app.reload();
  await open(app, 'Satz 1');
  assert.equal(await line(app).textContent(), 'Schritt 5 ›');
  assert.match(await suggestion(app), /35 kg/);
});

appTest('both places of an exercise follow', async (app) => {
  const plan = demoPlan();
  plan.routines.find((r) => r.id === 'demo-kurz').blocks.push({ slots: [{ exerciseId: 'demo-kniebeuge', alternatives: [] }] });
  await start(app, { plan });
  await open(app, 'Satz 1');
  await choose(app, '5 kg');
  // The second place, below the first: open its block by hand.
  await app.button(new RegExp(`^${KNEE} aufklappen:`)).click();
  await app.set(KNEE, 'Satz 1').click();
  assert.equal(await line(app).textContent(), 'Schritt 5 ›');
});

appTest('for an exercise the plan does not have, the step holds for this workout only', async (app) => {
  // Only a restored backup can bring a running workout whose exercise its plan does not have.
  const plan = demoPlan();
  const session = createSession(validatePlan(plan).plan, 'demo-kurz', [squats()], { id: 'running', now: NOW });
  plan.exercises = plan.exercises.filter((e) => e.id !== 'demo-kniebeuge');
  for (const routine of plan.routines) {
    routine.blocks = routine.blocks.filter((b) => b.slots.every((s) => s.exerciseId !== 'demo-kniebeuge'));
  }
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile({ plan, sessions: [squats()], active: { session } }));
  await app.answer('Überschreiben');
  await app.tab('Training');
  await open(app, 'Satz 1');
  await line(app).click();
  await sheet(app).getByText(/Gilt nur für dieses Training\.$/).waitFor();
  await app.click('5 kg', sheet(app));
  await plus(app);
  assert.equal(await weight(app).inputValue(), '35');
  await app.reload();
  await open(app, 'Satz 1');
  assert.equal(await line(app).textContent(), 'Schritt 5 ›');
  await choose(app, '10 kg');
  await app.click('Rückgängig');
  assert.equal(await line(app).textContent(), 'Schritt 5 ›');
});

for (const width of [390, 320]) {
  appTest(`the line is 44 px to the touch, fits and takes nothing from the buttons (${width} px)`, async (app) => {
    await app.page.setViewportSize({ width, height: 844 });
    await start(app);
    for (const size of ['', '24px']) {
      if (size) await app.page.evaluate((value) => document.documentElement.style.setProperty('font-size', value), size);
      else await open(app, 'Satz 1');
      // Opening a set is animated.
      await app.page.waitForFunction(() => !document.getAnimations().length);
      await line(app).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const found = await line(app).evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        const x = left + 10;
        let height = 0;
        for (let y = top - 40; y < bottom + 40; y += 1) if (document.elementFromPoint(x, y) === el) height += 1;
        // Each button of the weight must still be hit everywhere.
        const buttons = [...el.closest('.stepper').querySelectorAll('.step')].every((button) => {
          const box = button.getBoundingClientRect();
          return [box.top + 2, box.bottom - 2].every((y) => document.elementFromPoint(box.left + box.width / 2, y) === button);
        });
        return { height, buttons, inside: left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth };
      });
      assert.ok(found.height >= 44, `height ${found.height}`);
      assert.ok(found.buttons && found.inside, JSON.stringify(found));
    }
  });
}
