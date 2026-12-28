// Focus rings: for the keyboard only. The focus itself moves the same way after a tap.
import assert from 'node:assert/strict';
import { appTest, daysAgo, IPHONE, training } from './helpers.js';

const KNEE = 'Kniebeuge';

// Safari on the iPhone: a tapped button does not take the focus, so what a script focuses then matches
// :focus-visible. Chromium does so only if no click has given the focus last, hence the Tab first.
async function likeIPhone(app) {
  await app.page.keyboard.press('Tab');
  await app.page.evaluate(() => document.addEventListener('mousedown', (e) => {
    if (e.target.closest('input, textarea')) return;
    e.preventDefault();
    document.activeElement.blur();
  }, true));
}

/** What has the focus, whether the browser would ring it, and whether a ring is drawn on `el` or on it. */
const focus = (app) => app.page.evaluate(() => {
  const el = document.activeElement;
  return {
    name: (el.getAttribute('aria-label') ?? el.textContent).split(':')[0],
    visible: el.matches(':focus-visible'),
    ring: getComputedStyle(el).outlineStyle !== 'none',
  };
});
const ringOf = (locator) => locator.evaluate((el) => getComputedStyle(el).outlineStyle !== 'none');
const titled = (name) => ({ name, visible: true, ring: false });

async function workout(app) {
  const done = { 'demo-kniebeuge': [[30, 8], [30, 8], [30, 8]] };
  await app.seed({ sessions: [training({ id: 'f', date: daysAgo(7), done })] });
  await app.start('Ganzkörper (kurz)');
}

appTest('after a tap the titles of a menu and of the picker take the focus without a ring', { device: IPHONE }, async (app) => {
  await workout(app);
  await likeIPhone(app);
  await app.click(`Mehr zu ${KNEE}`);
  assert.deepEqual(await focus(app), titled(KNEE));
  await app.answer('Abbrechen');
  await app.click('Übung hinzufügen');
  assert.deepEqual(await focus(app), titled('Übung hinzufügen'));
  await app.click('Neue Übung anlegen', app.dialog());
  assert.deepEqual(await focus(app), titled('Neue Übung'));
  await app.click('Zurück', app.dialog());
  assert.deepEqual(await focus(app), titled('Übung hinzufügen'));
});

appTest('after a tap the title of a guide takes the focus without a ring', { device: IPHONE }, async (app) => {
  await app.tab('Einstellungen');
  await app.page.getByRole('switch', { name: 'Nach jedem Training' }).click();
  await likeIPhone(app);
  await app.click('Anleitung zum Schlüssel');
  assert.deepEqual(await focus(app), titled('Schlüssel von Google'));
});

appTest('a title has no ring for the keyboard either', async (app) => {
  await workout(app);
  await app.button(`Mehr zu ${KNEE}`).focus();
  await app.tapsCount();
  await app.page.keyboard.press('Enter');
  assert.deepEqual(await focus(app), titled(KNEE));
});

appTest('a set row focused by a script has a ring only for the keyboard', { device: IPHONE }, async (app) => {
  await workout(app);
  await likeIPhone(app);
  await app.set(KNEE, 'Satz 1').click();
  await app.click(/^Vorschlag übernehmen: /, app.exercise(KNEE));
  assert.deepEqual(await focus(app), { name: 'Satz 1 ändern', visible: true, ring: false });
  // Next comes the tick, whose ring is drawn inside its button.
  await app.page.keyboard.press('Tab');
  const tick = app.button('Satz 1 abhaken', app.exercise(KNEE));
  assert.equal(await tick.evaluate((el) => el === document.activeElement), true);
  assert.equal(await ringOf(tick.locator('.tick')), true);
  await app.page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await ringOf(tick.locator('.tick')), true, 'also with forced colours');
  await app.page.keyboard.press('Shift+Tab');
  assert.deepEqual(await focus(app), { name: 'Satz 1 ändern', visible: true, ring: true });
});

appTest('a text field keeps its ring, and typing there brings none back', { device: IPHONE }, async (app) => {
  await workout(app);
  await likeIPhone(app);
  await app.click('Übung hinzufügen');
  const search = app.field('Übung suchen');
  await search.click();
  assert.equal(await ringOf(search), true);
  await search.press('a');
  await search.press('ArrowLeft');
  await search.press('Space');
  await search.press('Enter'); // closes the keyboard of the phone
  await app.click('Abbrechen', app.dialog());
  await app.click(`Mehr zu ${KNEE}`);
  // As a script would after the menu: nothing was tapped to this button.
  await app.button('Abbrechen', app.dialog()).evaluate((el) => { document.activeElement.blur(); el.focus(); });
  assert.deepEqual(await focus(app), { name: 'Abbrechen', visible: true, ring: false });
  await app.page.keyboard.press('Escape');
  await app.button(`Mehr zu ${KNEE}`).focus();
  assert.equal((await focus(app)).ring, true, 'Escape is steering');
});

appTest('rings drawn beside the input follow the last input too', async (app) => {
  await app.tab('Einstellungen');
  const toggle = app.page.getByRole('switch', { name: 'Nach jedem Training' });
  const face = toggle.locator('+ span');
  await toggle.click();
  await app.page.keyboard.press('Tab');
  await app.page.keyboard.press('Shift+Tab');
  assert.equal(await ringOf(face), true);
  await app.heading('Einstellungen').click();
  await toggle.evaluate((el) => { el.blur(); el.focus(); });
  assert.equal(await ringOf(face), false);
});
