// The screens made of groups: rows in cards, the choice of a routine, and what must not break apart.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, training } from './helpers.js';

const sessions = () => [62, 55, 35, 28, 2].map((days, i) => training({
  id: `s${i}`, date: daysAgo(days), bodyweight: 80, done: { 'demo-kniebeuge': [[500 + i, 10]], 'demo-plank': [[0, 60]] },
}));

const radius = (locator) => locator.evaluate((el) => {
  const style = getComputedStyle(el);
  return [parseFloat(style.borderTopLeftRadius) > 0, parseFloat(style.borderBottomLeftRadius) > 0];
});

appTest('the routines are radios that the arrow keys move between', async (app) => {
  await app.seed();
  const [long, short] = [app.routine(/^Ganzkörper \(lang\)/), app.routine(/^Ganzkörper \(kurz\)/)];
  await long.focus();
  await app.page.keyboard.press('ArrowDown');
  assert.equal(await short.isChecked(), true);
  assert.equal(await short.evaluate((el) => el === document.activeElement), true);
  // Also after the view was drawn anew from the state.
  await app.tab('Verlauf');
  await app.tab('Training');
  assert.deepEqual([await long.isChecked(), await short.isChecked()], [false, true]);
});

appTest('each month of the history is one card, also when the list fills in parts', async (app) => {
  const many = Array.from({ length: 45 }, (_, i) => training({ id: `m${i}`, date: daysAgo(i + 1), done: { 'demo-plank': [[0, 60]] } }));
  await app.seed({ sessions: many });
  await app.tab('Verlauf');
  await app.page.waitForFunction(() => document.querySelectorAll('.months > li:not(.month)').length === 45);
  const rows = app.page.locator('.months > li:not(.month)');
  const shapes = [];
  for (let i = 0; i < 45; i += 1) shapes.push(await radius(rows.nth(i)));
  const months = await app.page.locator('.months > .month').count();
  assert.equal(shapes.filter(([top]) => top).length, months);
  assert.equal(shapes.filter(([, bottom]) => bottom).length, months);
});

appTest('the blocks of a routine keep the corners of their card when they change places', async (app) => {
  await app.seed();
  await app.tab('Einstellungen');
  await app.click(/^Plan bearbeiten/);
  await app.button(/^Ganzkörper \(kurz\)/).click();
  const blocks = app.page.locator('.plan-blocks > *');
  const count = await blocks.count();
  const check = async () => {
    assert.deepEqual(await radius(blocks.first()), [true, false]);
    assert.deepEqual(await radius(blocks.nth(1)), [false, false]);
    assert.deepEqual(await radius(blocks.nth(count - 1)), [false, true]);
  };
  await check();
  await app.click('Kniebeuge: Aktionen');
  await app.click('Nach unten');
  await check();
});

appTest('no number is parted from its unit, on a narrow phone with a large font', async (app) => {
  await app.page.setViewportSize({ width: 320, height: 800 });
  await app.seed({ sessions: sessions() });
  await app.page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  const broken = () => app.main().evaluate((main) => [...main.querySelectorAll('.together')]
    .filter((el) => el.getClientRects().length > 1).map((el) => el.textContent));
  // Labels of the tab bar stay inside their tabs.
  const spill = await app.page.locator('#tabs button').evaluateAll((list) => list.filter((el) => el.scrollWidth > el.clientWidth).length);
  assert.equal(spill, 0);
  for (const tab of ['Auswertung', 'Verlauf']) {
    await app.tab(tab);
    assert.deepEqual(await broken(), [], tab);
  }
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  assert.deepEqual(await broken(), [], 'exercise');
  assert.equal(await app.main().evaluate((main) => main.scrollWidth - main.clientWidth), 0);
  await app.click('Auswertung', app.main().locator('.back-bar'));
  await app.click('Muskeln', app.main());
  await app.page.getByText('Im Detail').click();
  // The laid out width: the bar draws itself in by a transform, which boundingBox() would include.
  const width = await app.page.locator('.muscle-bar .bar').first().evaluate((el) => parseFloat(getComputedStyle(el).width));
  assert.ok(width >= 60, `bar ${width}`);
});

appTest('a tap anywhere on the row of the body weight focuses its field', async (app) => {
  await app.seed({ plan: demoPlan() });
  await app.page.getByText('Körpergewicht', { exact: true }).click();
  assert.equal(await app.field('Körpergewicht (kg)').evaluate((el) => el === document.activeElement), true);
});

appTest('the field of the body weight is only as wide as a number, its placeholder is not cut off', async (app) => {
  await app.seed({ plan: demoPlan() });
  const field = app.field('Körpergewicht (kg)');
  assert.equal(await field.evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'placeholder cut off');
  await field.fill('102,5');
  const width = await field.evaluate((el) => el.offsetWidth / parseFloat(getComputedStyle(document.documentElement).fontSize));
  assert.ok(width <= 6, `width ${width}rem`);
  assert.equal(await field.evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'number cut off');
});

appTest('body weight and duration of a past training are one row each', async (app) => {
  await app.seed({ sessions: sessions() });
  await app.tab('Verlauf');
  await app.trainings().first().click();
  const rows = app.page.locator('.field-row');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  for (const row of await rows.all()) {
    const { height } = await row.boundingBox();
    assert.ok(height < 64, `height ${height}`);
  }
});
