// The frame of the app: the floating bars, the room the page leaves for them, the titles at the top, no zoom.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appTest, daysAgo, demoPlan, onBoth, ROOT, training } from './helpers.js';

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

/**
 * Touches the screen with fingers that move from one place to another: `from` and `to` list a point per
 * finger. Real touch events, so that the browser applies touch-action to them.
 */
async function touch(app, from, to) {
  const cdp = await app.context.newCDPSession(app.page);
  const send = (type, step) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: step === null ? [] : from
    .map(([x, y], id) => ({ id, x: x + (to[id][0] - x) * step, y: y + (to[id][1] - y) * step })) });
  await send('touchStart', 0);
  for (let i = 1; i <= 10; i += 1) {
    await send('touchMove', i / 10);
    await app.page.waitForTimeout(16);
  }
  await send('touchEnd', null);
  await app.page.waitForTimeout(300);
  await cdp.detach();
}

/** Two fingers move apart on the middle of an element. */
async function pinch(app, target) {
  await app.tapsCount();
  const { x, y, width, height } = await target.boundingBox();
  const [cx, cy] = [x + width / 2, y + height / 2];
  await touch(app, [[cx - 20, cy], [cx + 20, cy]], [[cx - 120, cy], [cx + 120, cy]]);
  return app.page.evaluate(() => visualViewport.scale);
}

async function nothingZooms(app) {
  await app.seed({ sessions: sessions() });
  const tabs = app.page.getByRole('navigation', { name: 'Bereiche' });
  assert.equal(await pinch(app, app.main()), 1, 'start');
  assert.equal(await pinch(app, tabs), 1, 'tab bar');
  await app.start('Ganzkörper (lang)');
  await app.main().evaluate((main) => { main.scrollTop = 300; });
  assert.equal(await pinch(app, app.main()), 1, 'scrolled workout');
  await app.main().evaluate((main) => { main.scrollTop = 0; });
  assert.equal(await pinch(app, app.main().getByRole('button', { name: /abhaken$/ }).first()), 1, 'button');
  await app.click('Beenden');
  assert.equal(await pinch(app, app.dialog()), 1, 'dialog');
}

// Either of the two is enough here; iOS needs touch-action.
onBoth('two fingers do not zoom into the app', nothingZooms);

onBoth('two fingers do not zoom where the viewport tag does not count', { load: false }, async (app) => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const open = html.replace(', maximum-scale=1, user-scalable=no', '');
  assert.notEqual(open, html);
  app.server.overrides.set('index.html', open);
  try {
    await app.load();
    await nothingZooms(app);
  } finally {
    app.server.overrides.delete('index.html');
  }
});

appTest('one finger still scrolls the page and drags along a chart', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 500 });
  await app.seed({ sessions: sessions() });
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await app.tapsCount();
  await touch(app, [[200, 350]], [[200, 150]]);
  assert.ok(await app.scrollTop() > 100, 'swiping up scrolls');
  const chart = app.main().getByRole('img').first();
  await chart.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await chart.evaluate((el) => {
    window.__drag = [];
    for (const type of ['pointermove', 'pointercancel']) el.addEventListener(type, () => window.__drag.push(type));
  });
  const { x, y, width, height } = await chart.boundingBox();
  await touch(app, [[x + 30, y + height / 2]], [[x + width - 30, y + height / 2]]);
  const drag = await app.page.evaluate(() => window.__drag);
  assert.ok(drag.length >= 8 && !drag.includes('pointercancel'), `the chart keeps the finger: ${drag}`);
});

appTest('the event of iOS for two fingers is cancelled', async (app) => {
  assert.equal(await app.page.evaluate(() => {
    const event = new Event('gesturestart', { bubbles: true, cancelable: true });
    document.querySelector('main').dispatchEvent(event);
    return event.defaultPrevented;
  }), true);
});
