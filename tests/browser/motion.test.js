// Motion: it follows what already happened, leaves nothing behind and stands still on request. And what
// came with it: holding plus or minus, sheets that close at once, the bar of the rest timer.
import assert from 'node:assert/strict';
import { ANDROID, appTest, daysAgo, demoPlan, IPHONE, NOW, training } from './helpers.js';

const KNEE = 'Kniebeuge';

const sessions = () => [21, 14, 7].map((days, i) => training({
  id: `m${i}`,
  date: daysAgo(days),
  bodyweight: 80,
  done: { 'demo-kniebeuge': [[30 + 2.5 * i, 10, 1]], 'demo-rudern': [[15, 12]] },
}));

/** What moves: ids of ui/motion.js and names of keyframes. Colour transitions and waiting charts do not count. */
const running = (app) => app.page.evaluate(() => document.getAnimations()
  .filter((a) => !a.transitionProperty && a.playState !== 'paused')
  .map((a) => a.id || a.animationName || '?'));
// Waits until everything has come to rest, except the rest bar, which runs for as long as the rest.
// A chart starts once the browser has reported it in view, a moment after its screen appeared.
const still = async (app) => {
  await new Promise((done) => setTimeout(done, 100));
  await app.page.waitForFunction(() => document.getAnimations()
    .every((a) => a.playState === 'paused' || a.effect.target.matches('.rest-bar')));
};
/** Clicks within one script and names the animations that exist before anything else could happen. */
const clickAndSee = (locator) => locator.evaluate((el) => {
  el.click();
  return document.getAnimations().filter((a) => !a.transitionProperty && a.playState !== 'paused')
    .map((a) => a.id || a.animationName || '?');
});
// The progress bar of the workout keeps its share as a custom property.
const leftovers = (app) => app.page.evaluate(() => [...document.querySelectorAll('[style]:not(.progress i), .leaving, dialog')]
  .map((el) => el.outerHTML.slice(0, 100)));

async function workout(app) {
  await app.seed({ sessions: sessions() });
  await app.start('Ganzkörper (kurz)');
}

// ---------- Holding plus and minus ----------

async function stepping(app) {
  await workout(app);
  await app.set(KNEE, 'Satz 1').click();
  const field = app.field('Wiederholungen', app.exercise(KNEE));
  const plus = app.button('Wiederholungen erhöhen', app.exercise(KNEE));
  await app.page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
  await app.page.clock.runFor(500);
  await plus.scrollIntoViewIfNeeded();
  await still(app);
  const box = await plus.boundingBox();
  const at = [box.x + box.width / 2, box.y + box.height / 2];
  const value = async () => Number(await field.inputValue());
  const press = async () => {
    await app.page.mouse.move(...at);
    await app.page.mouse.down();
  };
  return { field, plus, value, press, start: await value() };
}

appTest('holding plus counts on until the finger lifts, without a step for the click that follows', { clock: 'install' }, async (app) => {
  const { page } = app;
  const { plus, value, press, start } = await stepping(app);
  await press();
  await page.clock.runFor(390);
  assert.equal(await value(), start, 'not yet');
  await page.clock.runFor(20);
  assert.equal(await value(), start + 1);
  await page.clock.runFor(4 * 90);
  assert.equal(await value(), start + 5);
  await page.mouse.up();
  await page.clock.runFor(1000);
  assert.equal(await value(), start + 5, 'no extra step and nothing after release');

  await press();
  await page.mouse.up();
  assert.equal(await value(), start + 6, 'a tap is one step');
  await plus.focus();
  await page.keyboard.press('Enter');
  assert.equal(await value(), start + 7, 'and so is the keyboard');
});

appTest('holding stops when the pointer is cancelled, moves away, or there is nothing left to count', { clock: 'install' }, async (app) => {
  const { page } = app;
  const { field, plus, value, press, start } = await stepping(app);
  await press();
  await page.clock.runFor(500);
  await plus.dispatchEvent('pointercancel', { isPrimary: true });
  await page.clock.runFor(1000);
  assert.equal(await value(), start + 2);
  await page.mouse.up(); // Chromium never cancelled for real, so its click follows: it must not count either
  assert.equal(await value(), start + 2);

  await press(); // a finger that starts to scroll
  const box = await plus.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30);
  await page.clock.runFor(1000);
  await page.mouse.up();
  assert.equal(await value(), start + 2);

  await field.fill('3');
  const minus = app.button('Wiederholungen verringern', app.exercise(KNEE));
  const low = await minus.boundingBox();
  await page.mouse.move(low.x + low.width / 2, low.y + low.height / 2);
  await page.mouse.down();
  await page.clock.runFor(2000);
  assert.equal(await value(), 0);
  assert.ok(await minus.isDisabled());
  await page.mouse.up();
  await plus.click();
  assert.equal(await value(), 1, 'the next tap counts');
});

appTest('holding with a finger counts on and adds nothing on release', { device: ANDROID, clock: 'real' }, async (app) => {
  const { page } = app;
  await workout(app);
  await app.set(KNEE, 'Satz 1').click();
  const plus = app.button('Wiederholungen erhöhen', app.exercise(KNEE));
  const field = app.field('Wiederholungen', app.exercise(KNEE));
  await plus.scrollIntoViewIfNeeded();
  await still(app);
  const box = await plus.boundingBox();
  const cdp = await app.context.newCDPSession(page);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const start = Number(await field.inputValue());
  await touch('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]);
  await page.waitForFunction(([el, n]) => Number(el.value) >= n, [await field.elementHandle(), start + 4]);
  await touch('touchEnd', []);
  const released = Number(await field.inputValue());
  await new Promise((done) => setTimeout(done, 400));
  assert.equal(Number(await field.inputValue()), released);
  assert.equal(await page.evaluate(() => String(getSelection())), '');
});

// ---------- Dialogs ----------

appTest('a sheet is closed at once and only its picture leaves', async (app) => {
  await workout(app);
  const more = app.button(`Mehr zu ${KNEE}`);
  await more.click();
  const after = await app.button('Abbrechen', app.dialog()).evaluate((button) => {
    const dialog = button.closest('dialog');
    const sheet = dialog.classList.contains('sheet');
    button.click();
    return {
      sheet,
      open: dialog.open,
      found: document.querySelectorAll('dialog[open]').length,
      hidden: dialog.getAttribute('aria-hidden'),
      inert: dialog.hasAttribute('inert'),
      taps: getComputedStyle(dialog).pointerEvents,
      focus: document.activeElement.getAttribute('aria-label'),
      moving: dialog.getAnimations().length,
    };
  });
  assert.deepEqual(after, {
    sheet: true, open: false, found: 0, hidden: 'true', inert: true, taps: 'none', focus: `Mehr zu ${KNEE}`, moving: 1,
  });
  assert.equal(await app.dialog().count(), 0);
  await app.page.locator('dialog').waitFor({ state: 'detached' });
});

appTest('one dialog can follow another', async (app) => {
  await app.seed({ sessions: sessions() });
  await app.tab('Daten');
  await app.click('Alle Trainings löschen');
  await app.answer('Weiter');
  const second = app.page.getByRole('dialog', { name: 'Wirklich endgültig löschen?' });
  await second.waitFor();
  assert.equal(await app.dialog().count(), 1);
  await app.answer('Endgültig löschen');
  await app.page.getByRole('status').filter({ hasText: 'gelöscht' }).waitFor();
  await app.page.locator('dialog').waitFor({ state: 'detached' });
});

appTest('a dialog with a text field stays in the middle', async (app) => {
  await app.seed();
  await app.tab('Daten');
  await app.click('Plan bearbeiten');
  await app.click('Routine hinzufügen');
  assert.equal(await app.page.locator('dialog[open].sheet').count(), 0);
  await app.answer('Abbrechen');
});

// ---------- Nothing left behind, nothing on request ----------

async function tour(app, see) {
  await workout(app);
  await app.check(KNEE, 'Satz 1');
  await see();
  await app.set(KNEE, 'Satz 2').click();
  await app.click('Wiederholungen erhöhen', app.exercise(KNEE));
  await see();
  await app.set(KNEE, 'Satz 2').click();
  await app.click(`Mehr zu ${KNEE}`);
  await app.click('Abbrechen', app.dialog());
  await see();
  if (app.device === ANDROID) await app.click('Stopp', app.page.getByRole('timer'));
  await app.tab('Auswertung');
  await app.unfold('Im Detail');
  await app.button(/^Kniebeuge /).click();
  await see();
  await app.click('‹ Auswertung');
  await app.tab('Verlauf');
  await app.button(/13\.03\.2026/).click();
  await app.button(/^Satz 1 bearbeiten/).first().click();
  await see();
}

appTest('every animation ends and leaves no style, class or element', async (app) => {
  await tour(app, async () => {
    await still(app);
    assert.deepEqual(await leftovers(app), []);
  });
  assert.deepEqual(await running(app), [], 'not even the rest bar, once stopped');
});

appTest('with reduced motion nothing moves', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await app.page.addInitScript(() => {
    const { animate } = Element.prototype;
    window.__animated = 0;
    Element.prototype.animate = function counted(...args) {
      window.__animated += 1;
      return animate.apply(this, args);
    };
  });
  await app.load();
  await tour(app, async () => {
    assert.deepEqual(await running(app), []);
    assert.equal(await app.page.evaluate(() => window.__animated), 0);
  });
});

appTest('with reduced motion the rest bar still shows what is left', { clock: 'install' }, async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await workout(app);
  await app.page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
  await app.check(KNEE, 'Satz 1');
  await app.page.clock.runFor(75000);
  assert.equal(await app.page.locator('.rest-bar rect').getAttribute('width'), '50.0%');
  assert.deepEqual(await running(app), []);
});

// ---------- Screens and charts ----------

appTest('screens and charts move only when they come on screen within the app', async (app) => {
  await app.seed({ sessions: sessions() });
  const bar = app.page.getByRole('navigation');
  assert.ok((await clickAndSee(app.button('Auswertung', bar))).includes('screen'));
  await still(app);
  assert.deepEqual(await clickAndSee(app.button('Gesamt')), []);
  assert.ok((await clickAndSee(app.button(/^Kniebeuge /))).includes('screen'));
  await app.page.waitForFunction(() => document.getAnimations().some((a) => a.id === 'chart' && a.playState === 'running'));
  await still(app);
  assert.deepEqual(await clickAndSee(app.button('Gewicht')), []);
  await app.page.getByRole('img', { name: /^Gewicht von/ }).click({ position: { x: 60, y: 60 } });
  assert.deepEqual(await running(app), []);
  await app.back();
  await app.heading('Auswertung').waitFor();
  assert.deepEqual(await running(app), [], 'the system animates its own back gesture');
});

/** Per chart of the page, the states of its animations. */
const charts = (app) => app.page.evaluate(() => Object.fromEntries(['.figure', '.radar'].map((selector) => [
  selector.slice(1),
  [...new Set(document.querySelector(selector).getAnimations({ subtree: true }).map((a) => `${a.playState} at ${a.currentTime}`))],
])));
const seen = (app, selector) => app.page.locator(selector).evaluate((el) => el.scrollIntoView({ block: 'center' }));

async function below(app) {
  await app.seed({ sessions: sessions() });
  await app.page.setViewportSize({ width: 390, height: 500 });
  await app.tab('Auswertung');
}

appTest('a chart below the fold waits until it is seen, then draws once', async (app) => {
  await below(app);
  await app.page.waitForFunction(() => document.querySelector('.figure').getAnimations({ subtree: true }).length === 0);
  assert.deepEqual((await charts(app)).radar, ['paused at 0']);
  await app.click('Gesamt'); // a render in between
  await seen(app, '.radar');
  await app.page.waitForFunction(() => document.querySelector('.radar').getAnimations({ subtree: true }).length === 0);
  await app.page.locator('main').evaluate((el) => { el.scrollTop = 0; });
  await seen(app, '.radar');
  assert.deepEqual((await charts(app)).radar, []);
});

appTest('a chart not yet seen is complete after the system\'s back gesture', async (app) => {
  await below(app);
  await app.button(/^Kniebeuge /).click();
  await app.back();
  await app.heading('Auswertung').waitFor();
  assert.deepEqual(await charts(app), { figure: [], radar: [] });
});

appTest('without IntersectionObserver every chart is complete at once', { load: false }, async (app) => {
  await app.page.addInitScript(() => { delete window.IntersectionObserver; });
  await app.load();
  await below(app);
  assert.deepEqual(await charts(app), { figure: [], radar: [] });
});

// ---------- Checking a set ----------

const played = (names) => names.filter((n) => ['tick', 'pop', 'shine'].includes(n)).sort();

appTest('a check is drawn once and not again when the workout comes back on screen', async (app) => {
  await workout(app);
  const names = await clickAndSee(app.button('Satz 1 abhaken', app.exercise(KNEE)));
  assert.ok(names.includes('tick') && names.includes('pop'), names.join());
  await still(app);
  await app.tab('Verlauf');
  await app.tab('Training');
  assert.deepEqual(played(await running(app)), []);
  assert.deepEqual(played(await clickAndSee(app.button('Satz 1 wieder öffnen', app.exercise(KNEE)))), [], 'unchecking is quiet');
});

appTest('a new record pops with its check', async (app) => {
  await workout(app);
  await app.set(KNEE, 'Satz 1').click();
  await app.field('Gewicht (kg)', app.exercise(KNEE)).fill('60');
  const names = await clickAndSee(app.button('Satz 1 abhaken', app.exercise(KNEE)));
  assert.deepEqual(played(names), ['pop', 'pop', 'shine', 'tick']);
});

appTest('iPhone: the check is drawn when the app is seen again', { device: IPHONE }, async (app) => {
  const { page } = app;
  const comeBack = () => page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    return document.getAnimations().map((a) => a.id);
  });
  await workout(app);
  assert.deepEqual(played(await clickAndSee(app.button('Satz 1 abhaken', app.exercise(KNEE)))), []);
  assert.deepEqual(played(await comeBack()), ['pop', 'tick']);
  await still(app);
  assert.deepEqual(played(await comeBack()), [], 'only once');

  await clickAndSee(app.button('Satz 2 abhaken', app.exercise(KNEE)));
  await app.click('Satz 2 wieder öffnen', app.exercise(KNEE));
  assert.deepEqual(played(await comeBack()), [], 'no longer done');
});

// ---------- Rest bar ----------

const drained = (app) => app.page.locator('.rest-bar').evaluate((el) => {
  const [a] = el.getAnimations();
  return a ? a.currentTime / a.effect.getComputedTiming().duration : null;
});

appTest('the rest bar runs down and is right again after a reload', { clock: 'install' }, async (app) => {
  const { page } = app;
  await workout(app);
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
  await app.check(KNEE, 'Satz 1');
  assert.ok(await drained(app) < 0.05);
  await page.clock.runFor(60000);
  assert.ok(Math.abs(await drained(app) - 0.4) < 0.02);
  await app.reload();
  await page.getByRole('timer').waitFor();
  assert.ok(Math.abs(await drained(app) - 0.4) < 0.02);
  await app.click('Stopp', page.getByRole('timer'));
  await page.getByRole('timer').waitFor({ state: 'hidden' });
  await page.clock.runFor(1000);
  await still(app);
  assert.deepEqual(await leftovers(app), []);
});

appTest('a rest stored by an older version has no bar and no error', async (app) => {
  await workout(app);
  await app.page.evaluate(() => localStorage.setItem('restEndsAt', String(Date.now() + 90000)));
  await app.reload();
  await app.page.getByRole('timer').getByText('Pause 1:30').waitFor();
  assert.equal(await app.page.locator('.rest-bar rect').getAttribute('width'), '0.0%');
  assert.equal(await drained(app), null);
});

// ---------- Taking over a suggestion ----------

// Four work sets; the third already has the weight and repetitions that will be offered to it.
async function takeOver(app) {
  const plan = demoPlan();
  const squat = plan.exercises.find((e) => e.name === KNEE);
  squat.sets = 4;
  plan.routines.find((r) => r.name === 'Ganzkörper (kurz)').blocks[0].slots[0].setCount = 4;
  await app.seed({ plan, sessions: [training({ id: 'four', date: daysAgo(7), done: { 'demo-kniebeuge': Array(4).fill([30, 8]) } })] });
  await app.start('Ganzkörper (kurz)');
  await app.set(KNEE, 'Satz 3').click();
  await app.field('Wiederholungen', app.exercise(KNEE)).fill('9');
}

const offered = (app) => app.button(/^Vorschlag übernehmen: /, app.exercise(KNEE));
/** Taps the suggestion and describes what starts with it: the field, set or button each animation is on. */
const tapAndSee = (locator) => locator.evaluate((el) => {
  el.click();
  return document.getAnimations().filter((a) => ['roll', 'tick', 'wave'].includes(a.id)).map((a) => {
    const { target } = a.effect;
    if (a.id === 'tick') return { id: 'tick', in: target.closest('button').textContent.slice(0, 22) };
    if (a.id === 'wave') {
      return { id: 'wave', set: target.querySelector('.badge').textContent, delay: a.effect.getTiming().delay };
    }
    const from = a.effect.getKeyframes()[0].transform;
    return { id: 'roll', field: target.getAttribute('aria-label'), from: from.includes('-') ? 'above' : 'below' };
  });
});
const of = (seen, id) => seen.filter((a) => a.id === id).map(({ id: _, ...rest }) => rest);

appTest('taking over rolls what changed, draws the tick and runs a wave over the other changed sets', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await still(app);
  const seen = await tapAndSee(offered(app));
  assert.deepEqual(of(seen, 'roll'), [{ field: 'Wiederholungen', from: 'below' }], 'the weight stays');
  assert.deepEqual(of(seen, 'tick'), [{ in: 'Vorschlag übernommen: ' }]);
  assert.deepEqual(of(seen, 'wave'), [{ set: '2', delay: 120 }, { set: '4', delay: 190 }], 'set 3 had it already');
  await still(app);
  assert.deepEqual(await running(app), []);
  assert.deepEqual(await leftovers(app), []);
});

appTest('numbers roll from above when they shrink, and no wave without other changed sets', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 4').click();
  await app.field('Gewicht (kg)', app.exercise(KNEE)).fill('40');
  await still(app);
  const seen = await tapAndSee(offered(app));
  assert.deepEqual(of(seen, 'roll'), [{ field: 'Gewicht (kg)', from: 'above' }, { field: 'Wiederholungen', from: 'below' }]);
  assert.deepEqual(of(seen, 'wave'), []);
});

appTest('the tick is simply there when plus, minus or the start make a set equal its suggestion', async (app) => {
  await takeOver(app);
  const knee = app.exercise(KNEE);
  const taken = app.button(/^Vorschlag übernommen: /, knee);
  const quiet = async () => {
    await taken.waitFor();
    assert.equal(await taken.locator('svg[aria-hidden="true"]').count(), 1);
    assert.ok(!(await running(app)).some((id) => id === 'tick' || id === 'wave'));
  };
  await app.click('Wiederholungen verringern', knee);
  await app.click('Wiederholungen erhöhen', knee);
  await quiet();
  assert.equal(await offered(app).count(), 0);
  await app.button(/^Aufwärmsatz ändern/, knee).first().click();
  await quiet();
});

appTest('checking off right after taking over works', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await tapAndSee(offered(app));
  await app.button('Satz 1 abhaken', app.exercise(KNEE)).evaluate((el) => el.click());
  assert.equal(await app.button('Satz 1 wieder öffnen', app.exercise(KNEE)).getAttribute('aria-pressed'), 'true');
  await still(app);
  assert.deepEqual(await leftovers(app), []);
});

appTest('with reduced motion taking over moves nothing', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  assert.deepEqual(await tapAndSee(offered(app)), []);
  assert.equal(await app.button(/^Vorschlag übernommen: /, app.exercise(KNEE)).locator('svg').count(), 1);
});
