// „Zeit heute“ on the start page and „Zeit wird knapp“ in the running workout.
import assert from 'node:assert/strict';
import { appTest, backupFile, daysAgo, onBoth, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const PUSH = 'Liegestütz';
const ROW = 'Kabelrudern';
const PLANK = 'Unterarmstütz';
const SHORT = 'Ganzkörper (kurz)';

const lastWeek = () => training({
  id: 'week-before',
  date: daysAgo(7),
  bodyweight: 80,
  done: {
    'demo-kniebeuge': [[30, 10, 1], [30, 10, 1]],
    'demo-liegestuetz': [[0, 12, 1], [0, 11, 1]],
    'demo-rudern': [[15, 12, 0], [15, 9, 2]],
    'demo-plank': [[0, 60]],
  },
});

const time = (app) => app.field('Zeit heute');
const outcome = (app) => app.main().locator('.outcome');
const box = (app, name) => app.page.getByRole('checkbox', { name: new RegExp(`^${name} `) });
const names = (app) => app.page.getByRole('checkbox').evaluateAll((list) => list
  .map((el) => el.closest('label').textContent));
// Where the button is in the page, however far that has scrolled.
const top = (app) => app.button('Training starten')
  .evaluate((el) => Math.round(el.getBoundingClientRect().top + el.closest('main').scrollTop));

async function home(app) {
  await app.seed({ sessions: [lastWeek()] });
  await app.routine(new RegExp(`^Ganzkörper \\(kurz\\)`)).click();
}

onBoth('a time cuts the routine; ticks put exercises in and out; the button stays where it is', async (app) => {
  const { page } = app;
  await home(app);
  assert.equal(await time(app).inputValue(), '');
  assert.equal(await time(app).getAttribute('placeholder'), 'egal');
  assert.equal(await outcome(app).textContent(), 'Ganzes Training · 4 Übungen · 7 Sätze');
  assert.equal(await app.button('Zeit heute erhöhen').isDisabled(), true);
  assert.equal(await page.getByRole('checkbox').count(), 0);
  const at = await top(app);

  // From no limit, − goes below the estimate of 25 minutes.
  await app.click('Zeit heute verringern');
  assert.equal(await time(app).inputValue(), '20');
  await app.click('Zeit heute verringern');
  assert.equal(await time(app).inputValue(), '15');
  assert.equal(await app.button('Zeit heute verringern').isDisabled(), true);
  assert.match(await outcome(app).textContent(), /^\d von 4 Übungen · \d+ Sätze? · ca\.\s1\d Min\.$/);
  assert.equal(await top(app), at);
  assert.equal(await page.getByRole('checkbox').count(), 4);
  assert.equal(await app.button('Zurücksetzen').count(), 0);

  const out = (await names(app)).find((text) => text.endsWith('heute nicht')).replace('heute nicht', '');
  await box(app, out).click();
  assert.equal(await box(app, out).isChecked(), true);
  const other = (await names(app)).find((text) => !text.endsWith('heute nicht') && !text.startsWith(out)).replace(/\d.*$/, '');
  await box(app, other).click();
  assert.equal(await box(app, other).isChecked(), false);
  assert.ok((await names(app)).includes(`${other}heute nicht`));
  await app.click('Zurücksetzen');
  assert.equal(await box(app, out).isChecked(), false);

  for (const name of [KNEE, PUSH, ROW, PLANK]) if (!await box(app, name).isChecked()) await box(app, name).click();
  assert.match(await outcome(app).textContent(), /^Zu lang: ca\.\s\d+ statt 15 Min\.$/);
  assert.equal(await top(app), at);
  await app.click('Zurücksetzen');

  // Typed; long enough, then nothing again.
  await time(app).fill('90');
  assert.equal(await outcome(app).textContent(), 'Das ganze Training passt.');
  assert.equal(await page.getByRole('checkbox').count(), 0);
  await time(app).fill('');
  assert.equal(await outcome(app).textContent(), 'Ganzes Training · 4 Übungen · 7 Sätze');
  assert.equal(await top(app), at);
});

appTest('a shortened start has the fewer sets; history, backup and restore keep that it was cut', async (app) => {
  const { page } = app;
  await home(app);
  await time(app).fill('15');
  const chosen = await names(app);
  const left = chosen.filter((text) => text.endsWith('heute nicht')).length;
  assert.ok(left > 0);
  await app.click('Training starten');
  await app.button('Beenden').waitFor();
  assert.equal(await app.main().locator('article h2').count(), 4 - left);
  await app.check(chosen.find((text) => !text.endsWith('heute nicht')).replace(/\d.*$/, ''), 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');

  await app.heading(SHORT).waitFor();
  await page.getByText('Gekürzt auf 15 Min.').waitFor();
  assert.equal(await page.getByText('Volumen zum letzten Mal').count(), 0);
  await app.tab('Training');
  assert.equal(await time(app).inputValue(), '', 'the field is empty again');

  await app.tab('Einstellungen');
  const file = await app.shareFile('Sicherung erstellen');
  const stored = JSON.parse(file.text);
  assert.equal(stored.sessions.find((s) => s.id !== 'week-before').minutes, 15);
  await app.chooseFile('Sicherung wiederherstellen', 'sicherung.json', stored);
  await app.answer('Überschreiben');
  await page.getByRole('status').filter({ hasText: 'Sicherung wiederhergestellt' }).waitFor();
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await page.getByText('Gekürzt auf 15 Min.').waitFor();
});

const sheet = (app) => app.page.getByRole('dialog', { name: 'Zeit wird knapp' });
const header = (app) => app.button(/^Restzeit ca\.\s\d+ Min\., Training kürzen$/);

onBoth('the running workout is cut from the sheet, and „Rückgängig“ brings back what was there', async (app) => {
  const { page } = app;
  await home(app);
  await app.click('Training starten');
  await app.check(KNEE, 'Aufwärmsatz');
  await app.check(KNEE, 'Satz 1');
  await (await app.note(ROW)).fill('Griff eng');
  await app.show(ROW);
  await app.set(ROW, 'Satz 2').click();
  await app.field('Wiederholungen', app.exercise(ROW)).fill('17');
  await app.set(ROW, 'Satz 2').click();
  const setsOf = async () => {
    const found = {};
    // One after another: each opens its block.
    for (const name of [KNEE, PUSH, ROW, PLANK]) found[name] = await app.sets(name);
    return found;
  };
  const before = await setsOf();
  const count = () => page.locator('.workout-sets').textContent();
  assert.equal(await count(), '1/7 Sätze');
  const headHeight = () => page.locator('.workout-head').evaluate((el) => el.getBoundingClientRect().height);
  const height = await headHeight();
  const target = await header(app).evaluate((el) => {
    const box_ = el.getBoundingClientRect();
    const x = box_.left + box_.width / 2;
    return Array.from({ length: 80 }, (_, i) => box_.top - 30 + i).filter((y) => el === document.elementFromPoint(x, y)
      || el.contains(document.elementFromPoint(x, y))).length;
  });
  assert.ok(target >= 43, `touched ${target} px high`);

  // Closing changes nothing, by the button and like the back gesture (Escape).
  await header(app).click();
  await app.click('Abbrechen', sheet(app));
  await sheet(app).waitFor({ state: 'detached' });
  await app.click('Zeit wird knapp');
  await page.keyboard.press('Escape');
  await sheet(app).waitFor({ state: 'detached' });
  assert.equal(await count(), '1/7 Sätze');

  await app.click('Zeit wird knapp');
  const field = app.field('Noch Zeit', sheet(app));
  const start = Number(await field.inputValue());
  assert.equal(start % 5, 0);
  await field.fill('5');
  const line = sheet(app).locator('.outcome');
  assert.match(await line.textContent(), /^Noch \d Übung(en)? · \d+ (Satz|Sätze) · ca\.\s\d Min\.$/);
  const out = sheet(app).getByRole('checkbox', { checked: false });
  assert.ok(await out.count() > 0);
  const first = (await sheet(app).getByRole('checkbox', { checked: true }).first()
    .evaluate((el) => el.closest('label').querySelector('.today-name').textContent));
  const boxes = sheet(app).getByRole('checkbox', { name: new RegExp(`^${first} `) });
  await boxes.click();
  assert.equal(await boxes.isChecked(), false);
  await app.click('Zurücksetzen', sheet(app));
  // Begun, it keeps two sets; turned off by hand, it ends with the one done.
  const knee = sheet(app).getByRole('checkbox', { name: new RegExp(`^${KNEE} `) });
  assert.equal(await knee.isChecked(), true);
  await knee.click();
  await sheet(app).getByRole('checkbox', { name: new RegExp(`^${KNEE} endet nach 1.Satz$`) }).waitFor();
  await app.click('Zurücksetzen', sheet(app));
  await app.click('Kürzen', sheet(app));
  await page.getByRole('status').filter({ hasText: /Gekürzt auf ca\.\s\d Min\./ }).waitFor();
  const after = await count();
  assert.notEqual(after, '1/7 Sätze');
  assert.equal(await headHeight(), height);
  await app.click('Rückgängig');
  assert.equal(await count(), '1/7 Sätze');
  assert.deepEqual(await setsOf(), before);
  assert.equal(await (await app.note(ROW)).inputValue(), 'Griff eng');

  await app.click('Zeit wird knapp');
  await app.field('Noch Zeit', sheet(app)).fill('5');
  await app.click('Kürzen', sheet(app));
  await app.click('Beenden');
  if (await app.dialog().count()) await app.answer('Beenden');
  await page.getByText(/Gekürzt auf \d+ Min\./).waitFor();
});

appTest('nothing left to do: no way to shorten', async (app) => {
  await app.seed({ plan: null });
  const plan = {
    schemaVersion: 1,
    name: 'P',
    exercises: [{ id: 'a', name: 'Kniebeuge', range: [8, 12], sets: [{}] }],
    routines: [{ id: 'r', name: 'R', blocks: [{ slots: [{ exerciseId: 'a' }] }] }],
  };
  await app.seed({ plan });
  await app.start();
  await header(app).waitFor();
  await app.check('Kniebeuge', 'Satz 1');
  await app.button('Zeit wird knapp').waitFor({ state: 'detached' });
  assert.equal(await header(app).count(), 0);
});

appTest('a sheet with large text at 320 px stays usable', async (app) => {
  const { page } = app;
  await app.seed({ plan: backupFile().plan, sessions: [lastWeek()] });
  await app.start(SHORT);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  await app.click('Zeit wird knapp');
  await app.field('Noch Zeit', sheet(app)).fill('10');
  const fits = await sheet(app).evaluate((el) => el.scrollWidth <= el.clientWidth);
  assert.equal(fits, true);
  await app.click('Kürzen', sheet(app));
  await sheet(app).waitFor({ state: 'detached' });
});
