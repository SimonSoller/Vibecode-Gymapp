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
  await app.tab('Einstellungen');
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
  await app.tab('Einstellungen');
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
  await app.click('Muskeln');
  await app.unfold('Im Detail');
  await see();
  await app.click('Übungen');
  await app.button(/^Kniebeuge /).click();
  await see();
  await app.click('Auswertung', app.main());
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
  assert.deepEqual(await clickAndSee(app.button('Auswertung', bar)), [], 'the marker is a transition');
  await still(app);
  assert.deepEqual(await clickAndSee(app.button('Muskeln')), [], 'the screen stays; its charts wait to be seen');
  await app.page.waitForFunction(() => document.getAnimations().some((a) => a.id === 'chart' && a.playState === 'running'));
  await still(app);
  assert.deepEqual(await clickAndSee(app.button('Gesamt')), []);
  await app.click('Übungen');
  assert.ok((await clickAndSee(app.button(/^Kniebeuge /))).includes('screen'));
  await app.page.waitForFunction(() => document.getAnimations().some((a) => a.id === 'chart' && a.playState === 'running'));
  await still(app);
  assert.deepEqual(await clickAndSee(app.button('Gewicht')), []);
  await app.page.getByRole('img', { name: /^Gewicht von/ }).click({ position: { x: 60, y: 60 } });
  assert.deepEqual(await running(app), []);
  await app.back();
  await app.heading('Auswertung').waitFor();
  assert.deepEqual(await running(app), [], 'the system animates its own back gesture');
  await app.button(/^Kniebeuge /).click();
  await still(app);
  await app.button('Auswertung', bar).click(); // the open tab leads back to its list, through the history
  await app.page.waitForFunction(() => document.getAnimations().some((a) => a.id === 'screen'));
});

/** The charts that have animations, moving or waiting. */
const moving = (app) => app.page.evaluate(() => [...document.querySelectorAll('.chart, .radar, .figure')]
  .filter((el) => el.getAnimations({ subtree: true }).some((a) => a.id === 'chart'))
  .map((el) => el.getAttribute('class').split(' ')[0]));

appTest('each chart draws itself only once; another exercise has its own', async (app) => {
  await app.seed({ sessions: sessions() });
  const allSeen = async () => {
    for (const selector of await moving(app)) await seen(app, `.${selector}`);
    await app.page.waitForFunction(() => !document.getAnimations().some((a) => a.id === 'chart'));
  };
  await app.tab('Auswertung');
  assert.deepEqual(await moving(app), []);
  await app.click('Muskeln');
  assert.deepEqual(await moving(app), ['figure', 'radar']);
  await allSeen();
  await app.click('Übungen');
  await app.click('Muskeln');
  assert.deepEqual(await moving(app), [], 'only once');
  await app.click('Übungen');
  await app.button(/^Kniebeuge /).click();
  assert.deepEqual(await moving(app), ['chart', 'figure']);
  await allSeen();
  await app.click('Auswertung', app.main());
  await app.heading('Auswertung').waitFor();
  assert.deepEqual(await moving(app), []);
  await app.button(/^Kniebeuge /).click();
  assert.deepEqual(await moving(app), []);
  await app.click('Auswertung', app.main());
  await app.button(/^Kabelrudern /).click();
  assert.deepEqual(await moving(app), ['chart', 'figure']);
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
  await app.click('Muskeln');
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
  await app.click('Übungen');
  await app.button(/^Kniebeuge /).click();
  const figure = () => app.page.locator('.figure').evaluate((el) => el.getAnimations({ subtree: true }).length);
  assert.ok(await figure() > 0, 'it waits below the fold');
  await app.button(/^13\.03\.2026/).click();
  await app.heading('Ganzkörper (kurz)').waitFor();
  await app.back();
  await app.heading('Kniebeuge').waitFor();
  assert.equal(await figure(), 0);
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
  await app.show(KNEE); // its work sets are done, so it folded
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
/** Taps the suggestion and describes what moves from then on: the closing rows and the rows that light up. */
const tapAndSee = (locator) => locator.evaluate((el) => {
  el.click();
  const animations = document.getAnimations().filter((a) => !a.transitionProperty);
  const of = (id) => animations.filter((a) => a.id === id);
  return {
    closing: of('rows').map((a) => a.effect.getComputedTiming().endTime),
    wave: of('wave').map((a) => [a.effect.target.closest('.set').querySelector('.badge').textContent, a.effect.getTiming().delay]),
    duration: [...new Set(of('wave').map((a) => a.effect.getTiming().duration))],
    others: animations.map((a) => a.id).filter((id) => ['roll', 'tick'].includes(id)),
  };
});
const fields = (app) => app.page.locator('.set-fields');
const focused = (app) => app.page.evaluate(() => ({
  label: document.activeElement.getAttribute('aria-label')?.split(':')[0],
  ring: document.activeElement.matches(':focus-visible'),
}));
/** The place of a set row below the workout header, once nothing moves or scrolls any more. */
const rowPlace = async (app, set) => {
  await still(app);
  await new Promise((done) => setTimeout(done, 700)); // a smooth scroll has no end to wait for
  return app.set(KNEE, set).evaluate((el) => {
    const main = document.getElementById('main');
    const header = [...main.querySelectorAll('*')].find((node) => getComputedStyle(node).position === 'sticky');
    return { top: el.getBoundingClientRect().top - header.getBoundingClientRect().bottom, scroll: main.scrollTop };
  });
};

appTest('taking over closes the set, then this row and the changed ones light up', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await still(app);
  const seen = await tapAndSee(offered(app));
  assert.equal(await fields(app).count(), 0, 'closed at once');
  assert.equal(seen.closing.length, 1);
  assert.deepEqual(seen.wave.map(([set]) => set), ['1', '2', '4'], 'set 3 had it already');
  assert.equal(seen.wave[0][1], seen.closing[0] + 300, 'a pause after the set is closed');
  assert.deepEqual(seen.wave.map(([, delay]) => delay - seen.wave[0][1]), [0, 150, 300]);
  assert.deepEqual(seen.duration, [600]);
  assert.deepEqual(seen.others, []);
  assert.deepEqual(await focused(app), { label: 'Satz 1 ändern', ring: false });
  await still(app);
  assert.deepEqual(await running(app), []);
  assert.equal(await app.page.locator('.wash').count(), 0, 'the light leaves nothing behind');
  assert.deepEqual(await leftovers(app), []);
});

appTest('every row lights up in the same rounded shape, a little beyond the text column', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await still(app);
  await tapAndHold(app);
  const shapes = await app.page.evaluate(() => {
    // Everything but the light has come to rest, as when the first row lights up.
    for (const a of window.__show) if (a.id !== 'wave') a.finish();
    return [...document.querySelectorAll('.wash')].map((wash) => {
      const light = wash.getBoundingClientRect();
      const text = wash.closest('.set').querySelector('.set-row').getBoundingClientRect();
      const lit = wash.closest('.next, .open');
      const inset = lit ? 8 : 0; // such a row has the margin itself
      return [getComputedStyle(wash).borderRadius, Math.round(text.left - light.left) + inset, Math.round(light.right - text.right) + inset];
    });
  });
  assert.equal(shapes.length, 3);
  for (const shape of shapes) assert.deepEqual(shape, shapes[0]);
  assert.equal(shapes[0][0], '18px');
});

appTest('after the keyboard the closed row shows the focus ring', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await offered(app).focus();
  await app.page.keyboard.press('Enter');
  assert.deepEqual(await focused(app), { label: 'Satz 1 ändern', ring: true });
});

appTest('only the tapped row lights up when no later set changes, also for a warm-up', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 4').click();
  await app.field('Gewicht (kg)', app.exercise(KNEE)).fill('40');
  await still(app);
  assert.deepEqual((await tapAndSee(offered(app))).wave.map(([set]) => set), ['4']);
  await app.button(/^Aufwärmsatz ändern/, app.exercise(KNEE)).first().click();
  await app.click('Wiederholungen erhöhen', app.exercise(KNEE));
  await still(app);
  const seen = await tapAndSee(offered(app));
  assert.deepEqual(seen.wave, [['W', seen.closing[0] + 300]]);
  assert.equal(await fields(app).count(), 0);
  assert.equal((await focused(app)).label, 'Aufwärmsatz ändern');
});

appTest('the closed row stays in place, or comes into view from above', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await offered(app).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const open = await rowPlace(app, 'Satz 1');
  assert.ok(open.top >= 0, 'the row is in view');
  await tapAndSee(offered(app));
  assert.equal((await rowPlace(app, 'Satz 1')).scroll, open.scroll);

  await app.set(KNEE, 'Satz 1').click();
  await app.click('Wiederholungen verringern', app.exercise(KNEE));
  await offered(app).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  assert.ok((await rowPlace(app, 'Satz 1')).top < 0, 'the row is above');
  await offered(app).evaluate((el) => el.click());
  const { top } = await rowPlace(app, 'Satz 1');
  assert.ok(top >= 0 && top < 40, `brought below the header: ${top}`);
});

appTest('the tick is simply there when plus, minus or the start make a set equal its suggestion', async (app) => {
  await takeOver(app);
  const knee = app.exercise(KNEE);
  const taken = app.button(/^Übernommen: /, knee);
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

appTest('the next tap works during the closing and the wave', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  const knee = app.exercise(KNEE);
  await tapAndSee(offered(app));
  await app.button('Satz 1 abhaken', knee).evaluate((el) => el.click());
  assert.equal(await app.button('Satz 1 wieder öffnen', knee).getAttribute('aria-pressed'), 'true');
  await app.set(KNEE, 'Satz 2').evaluate((el) => el.click());
  assert.equal(await app.button(/^Übernommen: /, knee).count(), 1, 'opened again');
  await app.set(KNEE, 'Satz 3').evaluate((el) => el.click());
  assert.equal(await fields(app).count(), 1, 'another one');
  await still(app);
  assert.deepEqual(await leftovers(app), []);
});

appTest('with reduced motion taking over closes at once and nothing lights up', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  assert.deepEqual(await tapAndSee(offered(app)), { closing: [], wave: [], duration: [], others: [] });
  assert.equal(await fields(app).count(), 0);
  assert.equal((await focused(app)).label, 'Satz 1 ändern');
});

// The values change when a row lights up. The clock of the animations is set by hand, in ms after the tap.
const CHANGE = 220 + 300 + 130; // the first row; each further one 150 later

/** Taps the suggestion, holds everything that started with it and returns the rows' names as they are now. */
const tapAndHold = (app) => offered(app).evaluate((el) => {
  el.click();
  window.__show = document.getAnimations().filter((a) => !a.transitionProperty);
  for (const animation of window.__show) animation.pause();
  return [...document.querySelectorAll('.set-summary')].map((row) => row.getAttribute('aria-label'));
});
const seek = (app, time) => app.page.evaluate((t) => {
  for (const animation of window.__show) {
    if (animation.playState === 'idle') continue; // cancelled
    if (t < animation.effect.getComputedTiming().endTime) animation.currentTime = t;
    else animation.finish(); // a paused one would not end by itself
  }
}, time);
/** What can be seen of the text of a work set: value and line below, old or new. */
const visible = (app, set) => app.set(KNEE, set).evaluate((row) => {
  const opacity = (el) => (el === row ? 1 : Number(getComputedStyle(el).opacity) * opacity(el.parentElement));
  const read = (selector) => [...row.querySelectorAll(selector)]
    .filter((el) => opacity(el) > 0.99).map((el) => el.textContent).join('').replace(/\s/g, '');
  return [read('.set-text > span:not(.was) :is(.num, .unit)'), read('.set-text > small :is(.num, .unit)')];
});
const old = (app) => app.page.locator('.set-text.was');
const rise = (app, set, selector) => app.set(KNEE, set).evaluate((row, s) => [...row.querySelectorAll(s)]
  .map((el) => Math.sign(Math.round(new DOMMatrix(getComputedStyle(el).transform).f))), selector);
const before = ['30kg×8', 'Vorschlag:30kg×9']; // without spaces
const after = ['30kg×9', 'Vorher:30kg×8'];

appTest('a row shows its old values until it lights up, one row after another', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await still(app);
  const names = await tapAndHold(app);
  assert.ok(names.some((name) => name.startsWith('Satz 1 ändern: 30 kg × 9')), 'the data changed at once');
  assert.equal(await old(app).count(), 3);
  assert.deepEqual(await old(app).evaluateAll((list) => list.map((el) => [el.getAttribute('aria-hidden'),
    getComputedStyle(el).pointerEvents])), Array(3).fill(['true', 'none']));
  await seek(app, CHANGE - 10);
  for (const set of ['Satz 1', 'Satz 2', 'Satz 4']) assert.deepEqual(await visible(app, set), before, set);
  await seek(app, CHANGE + 100);
  assert.deepEqual(await rise(app, 'Satz 1', '.was > span .num'), [0, -1], '30 stays, 8 leaves upwards');
  assert.deepEqual(await rise(app, 'Satz 1', '.set-text:not(.was) > span:not(.was) .num'), [0, 1], '9 comes from below');
  assert.deepEqual(await visible(app, 'Satz 2'), before, 'the next row waits');
  await seek(app, CHANGE + 270);
  assert.deepEqual(await visible(app, 'Satz 1'), after);
  assert.deepEqual(await visible(app, 'Satz 4'), before);
  await seek(app, 5000);
  await app.page.waitForFunction(() => !document.querySelector('.set-text.was'));
  for (const set of ['Satz 1', 'Satz 2', 'Satz 4']) assert.deepEqual(await visible(app, set), after, set);
});

appTest('a lower number comes from above', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 4').click();
  await app.field('Wiederholungen', app.exercise(KNEE)).fill('12');
  await still(app);
  await tapAndHold(app);
  await seek(app, CHANGE + 100);
  assert.deepEqual(await rise(app, 'Satz 4', '.was > span .num'), [0, 1]);
  assert.deepEqual(await rise(app, 'Satz 4', '.set-text:not(.was) > span:not(.was) .num'), [0, -1]);
});

appTest('another wording cross-fades as a whole line', async (app) => {
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await app.field('Gewicht (kg)', app.exercise(KNEE)).fill('0');
  await still(app);
  await tapAndHold(app);
  await seek(app, CHANGE - 10);
  assert.equal((await visible(app, 'Satz 1'))[0], '-×8');
  // The warm-ups follow the work weight, so they light up and wait like the work sets.
  assert.equal(await old(app).count(), 5);
  await seek(app, CHANGE + 100);
  assert.deepEqual(await rise(app, 'Satz 1', '.set-text span'), Array(await app.set(KNEE, 'Satz 1')
    .locator('.set-text span').count()).fill(0), 'nothing rolls');
  await seek(app, 5000);
  await app.page.waitForFunction(() => !document.querySelector('.set-text.was'));
  assert.equal((await visible(app, 'Satz 1'))[0], '30kg×9');
});

for (const [what, button] of [
  ['checking a set', (app) => app.button('Satz 2 abhaken', app.exercise(KNEE))],
  ['opening a row', (app) => app.set(KNEE, 'Satz 3')],
  ['„Rückgängig“', (app) => app.button('Rückgängig')],
]) {
  appTest(`${what} during the change shows every row's text at once`, async (app) => {
    await takeOver(app);
    await app.set(KNEE, 'Satz 1').click();
    await still(app);
    await tapAndHold(app);
    await seek(app, CHANGE + 50);
    await button(app).evaluate((el) => el.click());
    assert.equal(await old(app).count(), 0);
    assert.ok(!(await running(app)).includes('text'));
    assert.deepEqual(await app.page.evaluate(() => [...new Set([...document.querySelectorAll('.set-text, .set-text *')]
      .map((el) => getComputedStyle(el).opacity))]), ['1']);
    assert.equal((await visible(app, 'Satz 4'))[0], what === '„Rückgängig“' ? before[0] : after[0]);
  });
}

appTest('with reduced motion no copy of an old text is ever made', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await takeOver(app);
  await app.set(KNEE, 'Satz 1').click();
  await app.page.evaluate(() => {
    window.__copies = 0;
    new MutationObserver((records) => {
      for (const { addedNodes } of records) for (const node of addedNodes) window.__copies += !!node.matches?.('.was');
    }).observe(document.body, { subtree: true, childList: true });
  });
  await offered(app).click();
  assert.equal(await app.page.evaluate(() => window.__copies), 0);
  assert.deepEqual(await visible(app, 'Satz 1'), after);
});
