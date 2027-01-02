// The sheets at the lower edge: swiped down or tapped beside, they go like „Abbrechen“.
import assert from 'node:assert/strict';
import { appTest, onBoth } from './helpers.js';

const menuButton = (app) => app.button('Mehr zu Kniebeuge');

/** Waits until nothing of a dialog is left, not even on its way out. */
const gone = (app) => app.page.locator('dialog').first().waitFor({ state: 'detached' });

const still = (app) => app.page.waitForFunction(() => !document.querySelector('dialog')?.getAnimations().length);

async function openMenu(app) {
  await menuButton(app).click();
  await still(app);
  return app.dialog().boundingBox();
}

/** A finger moving `dy` down (or up) and `dx` across from the middle of `target`. */
async function swipe(app, target, dy, { dx = 0, ...options } = {}) {
  const { x, y, width, height } = await target.boundingBox();
  const [cx, cy] = [x + width / 2, y + height / 2];
  await app.touch([[cx, cy]], [[cx + dx, cy + dy]], { rest: 200, ...options });
}

/** The sheet is open and back where it belongs. */
async function stays(app, place, what) {
  // A touch event can still be on its way through the page when sending it returns.
  await app.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  // On its way back once no transform is left and nothing moves; a sheet that never gets there fails here.
  await app.page.waitForFunction(() => {
    const dialog = document.querySelector('dialog');
    return dialog && !dialog.style.transform && !dialog.getAnimations().length;
  }).catch(() => {});
  assert.deepEqual(await app.dialog().boundingBox(), place, what);
}

async function start(app) {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
}

onBoth('a sheet is swiped away, and only by a long or a quick move down', async (app) => {
  await start(app);
  const before = await app.sets('Kniebeuge');
  const place = await openMenu(app);
  const title = app.dialog().getByRole('heading');
  const add = app.button('Satz hinzufügen', app.dialog());

  await swipe(app, title, 60);
  await stays(app, place, 'a short move springs back');
  await swipe(app, title, -150);
  await stays(app, place, 'upwards it does not give way');
  await swipe(app, title, 5, { dx: 150 });
  await stays(app, place, 'sideways is no drag');
  await swipe(app, title, 250, { end: 'touchCancel' });
  await stays(app, place, 'a cancelled touch');
  await swipe(app, add, 40);
  await stays(app, place, 'a drag that began on a button does not press it');

  await swipe(app, title, 80, { end: null, rest: 0 });
  assert.equal((await app.dialog().boundingBox()).y, place.y + 72, 'it follows the finger');
  await app.touch([[10, 10]], [[10, 10]], { moves: 0, end: null }); // a second finger
  await stays(app, place, 'a second finger');
  await app.touch([[10, 10]], [[10, 10]], { moves: 0 });

  await swipe(app, title, 250);
  await gone(app);
  assert.equal((await openMenu(app)).y, place.y, 'the next one comes up to its place');

  await swipe(app, app.dialog().getByRole('heading'), 70, { moves: 3, step: 0, rest: 0, atOnce: true });
  await gone(app);

  await openMenu(app);
  await swipe(app, add, 250);
  await gone(app);
  assert.deepEqual(await app.sets('Kniebeuge'), before);
});

onBoth('a tap beside a sheet closes it, but not the second of a double tap', async (app) => {
  await start(app);
  await app.tapsCount();
  const { x, y, width, height } = await menuButton(app).boundingBox();
  const tapMenuButton = () => app.page.touchscreen.tap(x + width / 2, y + height / 2);
  await tapMenuButton();
  await tapMenuButton();
  await app.dialog().waitFor();
  const place = await app.dialog().boundingBox();
  assert.ok(y + height < place.y, 'the second tap was beside the sheet');
  await app.page.waitForTimeout(500);
  assert.equal(await app.dialog().count(), 1);

  // A press that began inside and ends beside it is no tap beside.
  await app.page.mouse.move(place.x + 20, place.y + 20);
  await app.page.mouse.down();
  await app.page.mouse.move(20, 20);
  await app.page.mouse.up();
  await app.page.touchscreen.tap(place.x + 6, place.y + 30); // its own padding
  assert.equal(await app.dialog().count(), 1);

  await app.page.touchscreen.tap(20, 20);
  await gone(app);
});

onBoth('swiping a question away answers it with no', async (app) => {
  await start(app);
  await app.check('Kniebeuge', 'Satz 1');
  await app.click('Training verwerfen');
  await still(app);
  await swipe(app, app.dialog().getByRole('heading'), 250);
  await gone(app);
  await app.click('Training verwerfen');
  await still(app);
  await app.page.waitForTimeout(500);
  await app.page.touchscreen.tap(20, 20);
  await gone(app);
  await app.settle();
  await app.reload();
  await app.button('Satz 1 wieder öffnen', app.exercise('Kniebeuge')).waitFor(); // nothing was discarded
  await app.button('Beenden').waitFor();
});

appTest('a sheet longer than the screen scrolls first and goes only from its top', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 360 });
  await start(app);
  await openMenu(app);
  const sheet = app.dialog();
  const top = () => sheet.evaluate((el) => el.scrollTop);
  const move = async (from, to) => {
    await app.touch([[195, from]], [[195, to]], { rest: 200 });
    await still(app);
    await app.page.waitForTimeout(300); // the fling
  };
  assert.ok(await sheet.evaluate((el) => el.scrollHeight > el.clientHeight + 40), 'it scrolls');
  await move(300, 120);
  assert.ok(await top() > 40, 'up scrolls it');
  const scrolled = await top();
  await move(150, 190);
  assert.ok(await top() < scrolled, 'down scrolls it back');
  assert.equal(await sheet.count(), 1);
  await sheet.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await move(120, 340);
  assert.equal(await sheet.count(), 1, 'a move that began further down only scrolls');
  await sheet.evaluate((el) => { el.scrollTop = 0; });
  await move(120, 340);
  await gone(app);
});

appTest('with reduced motion a swiped sheet is gone at once', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await start(app);
  const place = await openMenu(app);
  await swipe(app, app.dialog().getByRole('heading'), 60);
  assert.deepEqual(await app.dialog().boundingBox(), place);
  await swipe(app, app.dialog().getByRole('heading'), 250);
  assert.equal(await app.page.locator('dialog').count(), 0);
});
