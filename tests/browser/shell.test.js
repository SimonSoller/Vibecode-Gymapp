// The floating bars: their geometry, the room the page leaves for them, and the titles at the top.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, onBoth, training } from './helpers.js';

const sessions = () => Array.from({ length: 8 }, (_, i) => training({
  id: `s${i}`, date: daysAgo(3 * i + 2), done: { 'demo-kniebeuge': [[30, 8]], 'demo-liegestuetz': [[0, 12]] },
}));

const box = (app, selector) => app.page.locator(selector).evaluate((el) => {
  const { top, bottom, left, right, height } = el.getBoundingClientRect();
  return { top, bottom, left, right, height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) };
});

/** Scrolls to the end and says how far the last thing on the screen stays above the floating bars. */
async function clearance(app) {
  await app.main().evaluate((main) => Promise.all(main.getAnimations().map((a) => a.finished)));
  return app.page.evaluate(() => {
    const main = document.querySelector('main');
    main.scrollTop = main.scrollHeight;
    const last = Math.max(...[...main.querySelectorAll(':scope > *, :scope > ul > li')]
      .map((el) => el.getBoundingClientRect().bottom));
    const bars = [...document.querySelectorAll('#tabs, #rest:not([hidden])')].map((el) => el.getBoundingClientRect().top);
    return Math.min(...bars) - last;
  });
}

appTest('the tab bar is a capsule that keeps its distance to the edges, over the page', async (app) => {
  for (const [width, side] of [[390, 12], [320, 8]]) {
    await app.page.setViewportSize({ width, height: 700 });
    const tabs = await box(app, '#tabs');
    assert.deepEqual([tabs.left, width - tabs.right, 700 - tabs.bottom, tabs.height], [side, side, 10, 62]);
    assert.equal(tabs.radius, 31);
    assert.equal((await box(app, 'main')).bottom, 700, 'content scrolls behind it');
  }
});

onBoth('the end of every screen is reachable above the tab bar', async (app) => {
  await app.page.setViewportSize({ width: 320, height: 500 });
  await app.seed({ sessions: sessions() });
  const bad = [];
  const see = async (name) => {
    const free = await clearance(app);
    if (free < 0) bad.push(`${name}: ${free}`);
  };
  await see('start');
  for (const tab of ['Auswertung', 'Verlauf', 'Einstellungen']) {
    await app.tab(tab);
    await see(tab);
  }
  await app.click(/^Plan bearbeiten/);
  await see('editor');
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await see('exercise');
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await see('training');
  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  await see('workout');
  assert.deepEqual(bad, []);
});

appTest('the page makes room for the rest timer while it is shown', async (app) => {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  const room = () => app.main().evaluate((main) => parseFloat(getComputedStyle(main).paddingBottom));
  const without = await room();
  await app.check('Kniebeuge', 'Satz 1');
  const timer = app.page.getByRole('timer');
  await timer.waitFor();
  await app.page.waitForFunction(() => !document.querySelector('#rest').getAnimations().length);
  assert.equal(await room(), without + 54 + 8);
  const [rest, tabs] = [await box(app, '#rest'), await box(app, '#tabs')];
  assert.deepEqual([tabs.top - rest.bottom, rest.left, rest.right, rest.radius], [8, tabs.left, tabs.right, 27]);
  assert.ok(await clearance(app) >= 0, 'the last button stays reachable');
  await app.click('Stopp', timer);
  assert.equal(await room(), without);
});

appTest('the next set of the workout does not end up behind the bars', async (app) => {
  await app.page.setViewportSize({ width: 320, height: 500 });
  await app.seed();
  await app.start('Ganzkörper (lang)');
  for (let i = 0; i < 4; i += 1) {
    await app.page.locator('.set.next').getByRole('button', { name: /abhaken$/ }).click();
    await app.page.waitForFunction(() => !document.getAnimations().some((a) => a.id === 'block' || a.id === 'rows'));
    await app.page.waitForTimeout(400); // the smooth scroll
    const free = await app.page.evaluate(() => Math.min(...[...document.querySelectorAll('#rest:not([hidden]), #tabs')]
      .map((el) => el.getBoundingClientRect().top)) - document.querySelector('.set.next').getBoundingClientRect().bottom);
    assert.ok(free >= 0, `after set ${i + 1}: ${free}`);
  }
});

appTest('a focused field is brought above the tab bar', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 420 });
  await app.seed();
  const field = app.field('Körpergewicht (kg)');
  await field.focus();
  assert.ok((await field.boundingBox()).y + (await field.boundingBox()).height <= (await box(app, '#tabs')).top);
});

appTest('a large heading gives way to a small title in a bar at the top', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 420 });
  await app.seed({ sessions: sessions() });
  const bar = app.page.locator('#top-bar');
  const scroll = (to) => app.main().evaluate((main, y) => { main.scrollTop = y; }, to);
  for (const tab of ['Auswertung', 'Verlauf', 'Einstellungen']) {
    await app.tab(tab);
    assert.equal(await app.heading(tab).evaluate((el) => getComputedStyle(el).fontSize), '34px');
    await scroll(0); // a tab comes back where it was left
    await bar.waitFor({ state: 'hidden' });
    await scroll(9999);
    await bar.waitFor();
    assert.equal(await bar.locator('span').getAttribute('data-title'), tab);
    await scroll(0);
    await bar.waitFor({ state: 'hidden' });
  }
  await app.tab('Verlauf');
  await app.trainings().first().click();
  await scroll(9999);
  await app.page.locator('.back-title').waitFor();
  assert.equal(await bar.isVisible(), false, 'a detail view has its back bar');
  // Sizes of the layout: the view may still be moving in.
  assert.deepEqual(await app.button('Verlauf', app.main()).evaluate((el) => [el.offsetWidth, el.offsetHeight]), [44, 44]);
  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  await scroll(9999);
  assert.equal(await bar.isVisible(), false, 'the workout has its own header');
});
