// „Zeit heute“ on the start page, „Zeit wird knapp“ in the running workout, and the sheet of both.
import assert from 'node:assert/strict';
import { appTest, backupFile, daysAgo, onBoth, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const PUSH = 'Liegestütz';
const ROW = 'Kabelrudern';
const PLANK = 'Unterarmstütz';
const SHORT = 'Ganzkörper (kurz)';

// Ten invented exercises, some with an addition in brackets, and a routine of about half of them.
const TEN = [['squat', 'Kniebeuge (Langhantel)', 3], ['bench', 'Bankdrücken (Kurzhantel)', 3], ['row', 'Rudern am Kabel', 3],
  ['rdl', 'Rumänisches Kreuzheben', 3], ['pull', 'Latzug (weiter Griff)', 3], ['ohp', 'Schulterdrücken', 3],
  ['side', 'Seitheben', 2], ['curl', 'Bizepscurl', 2], ['tri', 'Trizepsdrücken am Kabel', 2], ['calf', 'Wadenheben (Maschine)', 3]];
const routine = (id, name, list) => ({ id, name, blocks: list.map(([exerciseId]) => ({ slots: [{ exerciseId }] })) });
const plan = {
  schemaVersion: 1,
  name: 'Testplan',
  exercises: TEN.map(([id, name, sets]) => ({
    id, name, range: [8, 12], restSeconds: 105, sets: Array.from({ length: sets }, () => ({})),
  })),
  routines: [routine('full', 'Lang', TEN), routine('half', 'Kurz', TEN.slice(0, 4))],
};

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

const row = (app) => app.button(/^Zeit heute: /);
const rowText = async (app) => (await row(app).getAttribute('aria-label')).replace('Zeit heute: ', '');
const sheet = (app, name = 'Zeit heute') => app.page.getByRole('dialog', { name });
const value = async (dialog) => (await dialog.locator('.time-value').textContent()).replaceAll('\u00a0', ' ');
const line = async (dialog) => (await dialog.locator('.outcome').textContent()).replaceAll('\u00a0', ' ');
const pageLine = async (app) => (await app.main().locator('.outcome').textContent()).replaceAll('\u00a0', ' ');
const chips = (dialog) => dialog.getByRole('group', { name: 'Zeit wählen' }).getByRole('button');
const chip = (dialog, name) => dialog.getByRole('group', { name: 'Zeit wählen' }).getByRole('button', { name, exact: true });
const pressed = (dialog) => dialog.locator('.segmented [aria-pressed="true"]').allTextContents();
const box = (dialog, name) => dialog.getByRole('checkbox', { name: new RegExp(`^${name} `) });
const ticked = (dialog) => dialog.getByRole('checkbox', { checked: true }).count();

// A sheet takes no tap right after it opened: the second of a double tap.
async function open(app, opener = row(app), name = 'Zeit heute') {
  await opener.click();
  const dialog = sheet(app, name);
  await dialog.waitFor();
  await app.page.waitForTimeout(450);
  return dialog;
}

// Waits until the sheet is gone, also its picture on the way out, and the choice has been drawn.
async function closed(app) {
  await app.page.locator('dialog').waitFor({ state: 'detached' });
}

async function pick(app, dialog, name, button) {
  await chip(dialog, name).click();
  await app.click(button, dialog);
  await closed(app);
}

// A finger from the middle of an element, `by` px downwards.
async function drag(app, locator, by) {
  const { x, y, width, height } = await locator.boundingBox();
  const from = [x + width / 2, y + height / 2];
  await app.touch([from], [[from[0], from[1] + by]]);
}

// Where the start button is in the page, however far that has scrolled.
const top = (app) => app.button('Training starten')
  .evaluate((el) => Math.round(el.getBoundingClientRect().top + el.closest('main').scrollTop));

onBoth('a time is picked in a sheet without a keyboard, and counts only with „Fertig“', async (app) => {
  const { page } = app;
  await app.seed({ plan });
  assert.equal(await rowText(app), 'egal');
  assert.equal(await pageLine(app), 'Ganzes Training · 10 Übungen · 27 Sätze');
  const at = await top(app);

  let dialog = await open(app);
  assert.equal(await dialog.getByRole('textbox').count() + await dialog.getByRole('spinbutton').count(), 0);
  assert.equal(await value(dialog), 'ohne Zeitlimit, ca. 70 Min.');
  assert.deepEqual(await chips(dialog).allTextContents(), ['Ganz', '60', '50', '40', '30']);
  assert.deepEqual(await pressed(dialog), ['Ganz']);
  assert.equal(await app.button('Zeit erhöhen', dialog).isDisabled(), true);
  assert.equal(await ticked(dialog), 10);
  await app.click('Zeit verringern', dialog);
  assert.equal(await value(dialog), '65 Min.');
  await app.click('Zeit erhöhen', dialog);
  assert.deepEqual(await pressed(dialog), ['Ganz']);

  // Every way out but „Fertig“ leaves what was there.
  const ways = [
    () => app.click('Abbrechen', dialog),
    () => page.keyboard.press('Escape'),
    () => drag(app, dialog.getByRole('heading'), 350),
    () => page.touchscreen.tap(3, 3),
  ];
  for (const leave of ways) {
    await chip(dialog, '40').click();
    assert.equal(await value(dialog), '40 Min.');
    assert.match(await line(dialog), /^\d+ von 10 Übungen · \d+ Sätze · ca\. \d+ Min\.$/);
    await leave();
    await closed(app);
    assert.equal(await rowText(app), 'egal');
    dialog = await open(app);
    assert.deepEqual(await pressed(dialog), ['Ganz']);
  }

  await chip(dialog, '40').click();
  const told = await line(dialog);
  await app.click('Fertig', dialog);
  await closed(app);
  assert.equal(await rowText(app), '40 Min.');
  assert.equal(await pageLine(app), told);
  assert.equal(await top(app), at);

  // Back with one tap.
  dialog = await open(app);
  assert.deepEqual(await pressed(dialog), ['40']);
  await pick(app, dialog, 'Ganz', 'Fertig');
  assert.equal(await rowText(app), 'egal');
  assert.equal(await top(app), at);
});

onBoth('ticks put exercises in and out; without a limit what is left out still marks the training', async (app) => {
  const { page } = app;
  await app.seed({ plan });
  let dialog = await open(app);
  await chip(dialog, '40').click();
  const before = await dialog.getByRole('checkbox').evaluateAll((list) => list.map((el) => el.checked));
  const out = dialog.getByRole('checkbox', { checked: false }).first();
  const name = await out.evaluate((el) => el.closest('label').querySelector('.today-name').textContent);
  assert.equal(await app.button('Zurücksetzen', dialog).count(), 0);
  await out.click();
  assert.equal(await box(dialog, name).isChecked(), true);
  await app.click('Zurücksetzen', dialog);
  assert.deepEqual(await dialog.getByRole('checkbox').evaluateAll((list) => list.map((el) => el.checked)), before);

  await chip(dialog, 'Ganz').click();
  for (const gone of ['Wadenheben', 'Seitheben', 'Bizepscurl']) await box(dialog, gone).click();
  assert.deepEqual(await pressed(dialog), ['Ganz']);
  const left = await value(dialog);
  const minutes = Number(left.match(/^ohne Zeitlimit, ca\. (\d+) Min\.$/)[1]);
  assert.ok(minutes < 70 && minutes % 5 === 0, left);
  assert.equal(await line(dialog), `7 von 10 Übungen · 20 Sätze · ca. ${minutes} Min.`);
  await app.click('Fertig', dialog);
  await closed(app);
  assert.equal(await rowText(app), 'egal');
  assert.equal(await pageLine(app), `7 von 10 Übungen · 20 Sätze · ca. ${minutes} Min.`);

  await app.click('Training starten');
  await app.button('Beenden').waitFor();
  assert.equal(await app.main().locator('article h2').count(), 7);
  await app.check('Kniebeuge (Langhantel)', 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');
  await page.getByText(`Gekürzt auf ${minutes} Min.`).waitFor();
});

appTest('a shortened start has the fewer sets; history, backup and restore keep that it was cut', async (app) => {
  const { page } = app;
  await app.seed({ sessions: [lastWeek()] });
  await app.routine(new RegExp(`^Ganzkörper \\(kurz\\)`)).click();
  let dialog = await open(app);
  await app.click('Zeit verringern', dialog);
  await app.click('Zeit verringern', dialog);
  assert.equal(await value(dialog), '15 Min.');
  assert.equal(await app.button('Zeit verringern', dialog).isDisabled(), true);
  const left = 4 - await ticked(dialog);
  assert.ok(left > 0);
  const first = await dialog.getByRole('checkbox', { checked: true }).first()
    .evaluate((el) => el.closest('label').querySelector('.today-name').textContent);
  await app.click('Fertig', dialog);
  await closed(app);
  await app.click('Training starten');
  await app.button('Beenden').waitFor();
  assert.equal(await app.main().locator('article h2').count(), 4 - left);
  await app.check(first, 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');

  await app.heading(SHORT).waitFor();
  await page.getByText('Gekürzt auf 15 Min.').waitFor();
  assert.equal(await page.getByText('Volumen zum letzten Mal').count(), 0);
  await app.tab('Training');
  assert.equal(await rowText(app), 'egal', 'nothing chosen for the next one');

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

appTest('a time as long as a shorter routine is no limit for it, and is still there for the long one', async (app) => {
  await app.seed({ plan });
  await pick(app, await open(app), '60', 'Fertig');
  assert.equal(await rowText(app), '60 Min.');
  await app.routine(/^Kurz/).click();
  assert.equal(await rowText(app), 'egal');
  assert.match(await pageLine(app), /^Ganzes Training · 4 Übungen/);
  const dialog = await open(app);
  assert.deepEqual(await pressed(dialog), ['Ganz']);
  assert.equal(await app.button('Zeit erhöhen', dialog).isDisabled(), true);
  const whole = Number((await value(dialog)).match(/(\d+) Min/)[1]);
  await app.click('Zeit verringern', dialog);
  assert.equal(await value(dialog), `${whole - 5} Min.`);
  await app.click('Abbrechen', dialog);
  await closed(app);
  await app.routine(/^Lang/).click();
  assert.equal(await rowText(app), '60 Min.');
});

appTest('a double tap on „Zeit heute“ chooses nothing in the sheet', async (app) => {
  const { page } = app;
  await app.seed({ plan });
  await page.setViewportSize({ width: 390, height: 844 });
  await app.tapsCount();
  const { x, y, width, height } = await row(app).boundingBox();
  const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  await tap();
  // As slow as a double tap gets: the sheet has come up by then.
  await page.waitForTimeout(300);
  await tap();
  const dialog = sheet(app);
  await dialog.waitFor();
  const under = await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py).closest('dialog label, dialog button'),
    [x + width / 2, y + height / 2]);
  assert.ok(under, 'the second tap was on a control of the sheet');
  assert.equal(await ticked(dialog), 10);
  assert.deepEqual(await pressed(dialog), ['Ganz']);
  await page.waitForTimeout(450);
  await tap();
  assert.ok(await ticked(dialog) < 10 || (await pressed(dialog))[0] !== 'Ganz', 'later it counts');
});

// The rows wholly within the visible part of the list.
const seen = (dialog) => dialog.evaluate((el) => {
  const list = el.querySelector('[data-scroll]').getBoundingClientRect();
  return [...el.querySelectorAll('input[type="checkbox"]')].filter((input) => {
    const box_ = input.closest('label').getBoundingClientRect();
    return box_.top >= list.top - 1 && box_.bottom <= list.bottom + 1;
  }).length;
});
const heights = (dialog) => dialog.evaluate((el) => [...new Set([...el.querySelectorAll('input[type="checkbox"]')]
  .map((input) => Math.round(input.closest('label').getBoundingClientRect().height)))]);
const safeAreas = (page, above, below) => page.evaluate(([a, b]) => {
  document.documentElement.style.setProperty('--inset-top', a);
  document.documentElement.style.setProperty('--safe-bottom', b);
}, [`${above}px`, `${below}px`]);

appTest('all ten exercises are to be seen on a large phone, and reached by scrolling on a small one', async (app) => {
  const { page } = app;
  await app.seed({ plan });
  await page.setViewportSize({ width: 390, height: 844 });
  await safeAreas(page, 47, 34);
  let dialog = await open(app);
  assert.equal(await seen(dialog), 10);
  assert.deepEqual(await heights(dialog), [46]);
  await chip(dialog, '30').click();
  assert.equal(await seen(dialog), 10);
  assert.deepEqual(await heights(dialog), [46]);
  await app.click('Abbrechen', dialog);
  await closed(app);

  await page.setViewportSize({ width: 320, height: 568 });
  await safeAreas(page, 20, 0);
  dialog = await open(app);
  const list = dialog.locator('[data-scroll]');
  const scrolled = () => list.evaluate((el) => el.scrollTop);
  assert.ok(await seen(dialog) < 10);
  for (const input of await dialog.getByRole('checkbox').all()) {
    await input.evaluate((el) => el.closest('label').scrollIntoView({ block: 'nearest' }));
    assert.equal(await input.evaluate((el) => {
      const box_ = el.closest('label').getBoundingClientRect();
      const around = el.closest('[data-scroll]').getBoundingClientRect();
      return box_.top >= around.top - 1 && box_.bottom <= around.bottom + 1;
    }), true);
  }
  await list.evaluate((el) => { el.scrollTop = 0; });

  // A finger in the list scrolls it, both ways, and leaves the sheet; on the title it takes the sheet away.
  await drag(app, list, -150);
  await page.waitForFunction(() => document.querySelector('dialog[open] [data-scroll]').scrollTop > 0);
  await page.waitForTimeout(600);
  await drag(app, list, 100);
  await page.waitForTimeout(600);
  assert.ok(await scrolled() >= 0);
  assert.equal(await dialog.count(), 1);
  await drag(app, dialog.getByRole('heading'), 350);
  await closed(app);
});

appTest('with large text the names go on in a second line instead of being cut', async (app) => {
  const { page } = app;
  await app.seed({ plan });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  const dialog = await open(app);
  await chip(dialog, '40').click();
  const cut = () => dialog.evaluate((el) => [...el.querySelectorAll('span, small')]
    .filter((part) => !part.matches('.sr-only, .check-mark') && part.scrollWidth > part.clientWidth + 1
      && getComputedStyle(part).display !== 'inline').map((part) => part.textContent));
  assert.deepEqual(await cut(), []);
  assert.ok((await heights(dialog)).some((height) => height > 44));
  assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await app.click('Fertig', dialog);
  await closed(app);
  assert.equal(await rowText(app), '40 Min.');
});

const workoutSheet = (app) => sheet(app, 'Zeit wird knapp');
const header = (app) => app.button(/^Restzeit ca\.\s\d+ Min\., Training kürzen$/);
// Down to the fewest minutes there are.
async function least(app, dialog) {
  const down = app.button('Zeit verringern', dialog);
  while (await down.isEnabled()) await down.click();
  assert.equal(await value(dialog), '5 Min.');
}

onBoth('the running workout is cut from the sheet, and „Rückgängig“ brings back what was there', async (app) => {
  const { page } = app;
  await app.seed({ sessions: [lastWeek()] });
  await app.routine(new RegExp(`^Ganzkörper \\(kurz\\)`)).click();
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
  await open(app, header(app), 'Zeit wird knapp');
  await app.click('Abbrechen', workoutSheet(app));
  await closed(app);
  await open(app, app.button('Zeit wird knapp'), 'Zeit wird knapp');
  await page.keyboard.press('Escape');
  await closed(app);
  assert.equal(await count(), '1/7 Sätze');

  let dialog = await open(app, app.button('Zeit wird knapp'), 'Zeit wird knapp');
  assert.equal(await dialog.getByRole('textbox').count(), 0);
  assert.equal(await chip(dialog, 'Ganz').count(), 0);
  assert.equal(Number((await value(dialog)).replace(' Min.', '')) % 5, 0);
  await least(app, dialog);
  assert.match(await line(dialog), /^Noch \d Übung(en)? · \d+ (Satz|Sätze) · ca\. \d Min\.$/);
  assert.ok(await dialog.getByRole('checkbox', { checked: false }).count() > 0);
  // Begun, it keeps two sets; turned off by hand, it ends with the one done.
  assert.equal(await box(dialog, KNEE).isChecked(), true);
  await box(dialog, KNEE).click();
  await dialog.getByRole('checkbox', { name: new RegExp(`^${KNEE} endet nach 1.Satz$`) }).waitFor();
  await app.click('Zurücksetzen', dialog);
  await app.click('Kürzen', dialog);
  await closed(app);
  await page.getByRole('status').filter({ hasText: /Gekürzt auf ca\.\s\d Min\./ }).waitFor();
  assert.notEqual(await count(), '1/7 Sätze');
  assert.equal(await headHeight(), height);
  await app.click('Rückgängig');
  assert.equal(await count(), '1/7 Sätze');
  assert.deepEqual(await setsOf(), before);
  assert.equal(await (await app.note(ROW)).inputValue(), 'Griff eng');

  dialog = await open(app, app.button('Zeit wird knapp'), 'Zeit wird knapp');
  await least(app, dialog);
  await app.click('Kürzen', dialog);
  await closed(app);
  await app.click('Beenden');
  if (await app.dialog().count()) await app.answer('Beenden');
  await page.getByText(/Gekürzt auf \d+ Min\./).waitFor();
});

appTest('the times to pick stay while the sheet is open, however far the time has counted down', { clock: 'install' }, async (app) => {
  const { page } = app;
  await app.seed({ plan });
  await app.start('Lang');
  await app.check('Kniebeuge (Langhantel)', 'Satz 1');
  const dialog = await open(app, header(app), 'Zeit wird knapp');
  const offered = await chips(dialog).allTextContents();
  assert.equal(offered.length, 4);
  await page.clock.fastForward('04:00');
  // Draws the sheet anew.
  await chip(dialog, offered[2]).click();
  assert.deepEqual(await chips(dialog).allTextContents(), offered);
});

appTest('nothing left to do: no way to shorten', async (app) => {
  await app.seed({
    plan: {
      schemaVersion: 1,
      name: 'P',
      exercises: [{ id: 'a', name: 'Kniebeuge', range: [8, 12], sets: [{}] }],
      routines: [{ id: 'r', name: 'R', blocks: [{ slots: [{ exerciseId: 'a' }] }] }],
    },
  });
  await app.start();
  await header(app).waitFor();
  await app.check('Kniebeuge', 'Satz 1');
  await app.button('Zeit wird knapp').waitFor({ state: 'detached' });
  assert.equal(await header(app).count(), 0);
});

appTest('the sheet of a workout with large text at 320 px stays usable', async (app) => {
  const { page } = app;
  await app.seed({ plan: backupFile().plan, sessions: [lastWeek()] });
  await app.start(SHORT);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  const dialog = await open(app, app.button('Zeit wird knapp'), 'Zeit wird knapp');
  await app.click('Zeit verringern', dialog);
  assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await app.click('Kürzen', dialog);
  await closed(app);
});
