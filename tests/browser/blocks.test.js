// The running workout shows one block open, folds the others to a row each and says where one is.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, IPHONE, NOW, onBoth, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const PUSH = 'Liegestütz';
const ROW = 'Kabelrudern';
const PLANK = 'Unterarmstütz';
const SHORT = [KNEE, PUSH, ROW, PLANK];

const lastWeek = () => training({
  id: 'week-before',
  date: daysAgo(7),
  bodyweight: 80,
  done: { 'demo-kniebeuge': [[30, 9, 1], [30, 8, 0]], 'demo-rudern': [[15, 12], [15, 9]], 'demo-liegestuetz': [[0, 12]] },
});

async function start(app, sessions = [lastWeek()]) {
  await app.seed({ sessions });
  await app.start('Ganzkörper (kurz)');
}

const folded = (app, name) => app.button(new RegExp(`^${name} aufklappen:`));
// The times are held together by spaces that do not break.
const label = async (app, name) => (await folded(app, name).getAttribute('aria-label')).replace(`${name} aufklappen: `, '').replace(/\u00a0/g, ' ');
/** The names of the exercises whose block is open. */
const open = async (app) => {
  const names = [];
  for (const name of SHORT) {
    if (!await folded(app, name).count()) names.push(name);
  }
  return names;
};
const still = async (app) => {
  await new Promise((done) => setTimeout(done, 80));
  await app.page.waitForFunction(() => document.getAnimations()
    .every((a) => a.playState === 'paused' || a.effect.target.matches('.rest-bar')));
  await app.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};
/** How far below the workout header a block starts. */
const belowHeader = (app, name) => app.heading(name, 2).evaluate((heading) => heading.closest('article').getBoundingClientRect().top
  - document.querySelector('.workout-head').getBoundingClientRect().bottom);
const near = (value, wanted, message) => assert.ok(Math.abs(value - wanted) <= 2, `${message ?? ''} ${value}, not ${wanted}`);
const finishSquats = async (app) => {
  await app.check(KNEE, 'Satz 1');
  await app.check(KNEE, 'Satz 2');
};

onBoth('only the block with the next set is open; a folded row says what it holds', async (app) => {
  await start(app);
  assert.deepEqual(await open(app), [KNEE]);
  assert.equal(await label(app, PUSH), '2 Sätze offen, 2 Sätze · ca. 5 Min. · 8–15 Wdh', 'no weight: the range');
  assert.equal(await label(app, ROW), '2 Sätze offen, 2 Sätze · ca. 6 Min. · 15 kg × 12');
  assert.equal(await label(app, PLANK), '1 Satz offen, 1 Satz · ca. 2 Min. · 30–60 s');
  assert.equal(await app.page.getByText('Supersatz · im Wechsel').count(), 1);
  for (const name of [PUSH, ROW, PLANK]) {
    assert.equal(await app.heading(name, 2).count(), 1, name);
    assert.equal(await folded(app, name).getAttribute('aria-expanded'), 'false');
    assert.ok((await folded(app, name).boundingBox()).height >= 48);
  }
  await finishSquats(app);
  assert.deepEqual(await open(app), [PUSH, ROW]);
  assert.equal(await label(app, KNEE), 'fertig, 30 kg × 9 · 30 kg × 8');
  await app.check(ROW, 'Satz 1');
  await folded(app, PLANK).click();
  assert.equal(await label(app, ROW), '1 Satz offen, 1 von 2 Sätzen · ca. 3 Min. · 15 kg × 12');
});

appTest('another order: a tapped block holds the next set, then the workout goes on as usual', async (app) => {
  await start(app);
  await app.set(KNEE, 'Satz 1').click();
  await folded(app, PLANK).click();
  assert.deepEqual(await open(app), [PLANK]);
  assert.deepEqual(await app.highlighted([PLANK]), [`${PLANK}: Satz 1`]);
  await app.check(PLANK, 'Satz 1');
  assert.deepEqual(await open(app), [KNEE], 'the first block with something left');
  assert.equal(await app.main().locator('.set-fields').count(), 0, 'the set closed with its block');
  await folded(app, ROW).click(); // either row of a superset opens it
  assert.deepEqual(await open(app), [PUSH, ROW]);
  assert.deepEqual(await app.highlighted([PUSH, ROW]), [`${PUSH}: Satz 1`]);
});

appTest('a finished block opens to look at and folds by its heading; the next set stays', async (app) => {
  await start(app);
  await finishSquats(app);
  await app.check(PUSH, 'Satz 1');
  await folded(app, KNEE).click();
  assert.deepEqual(await open(app), [KNEE]);
  await (await app.note(KNEE)).fill('tief');
  const fold = app.button(`${KNEE} zuklappen`);
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  await fold.click();
  assert.deepEqual(await open(app), [PUSH, ROW]);
  assert.deepEqual(await app.highlighted([PUSH, ROW]), [`${ROW}: Satz 1`]);
  await folded(app, KNEE).click();
  assert.equal(await app.field('Notiz', app.exercise(KNEE)).inputValue(), 'tief');
});

appTest('with every set done all is folded and „Beenden“ calls; a warm-up left out holds nothing open', async (app) => {
  await start(app);
  await finishSquats(app); // neither warm-up is checked
  assert.deepEqual(await open(app), [PUSH, ROW]);
  for (const [name, set] of [[PUSH, 'Satz 1'], [ROW, 'Satz 1'], [PUSH, 'Satz 2'], [ROW, 'Satz 2']]) await app.check(name, set);
  await app.check(PLANK, 'Satz 1');
  assert.deepEqual(await open(app), []);
  assert.match(await app.button('Beenden').getAttribute('class'), /primary/);
});

appTest('a new best stays visible on the folded row', async (app) => {
  await start(app);
  await app.set(KNEE, 'Satz 1').click();
  await app.field('Gewicht (kg)', app.exercise(KNEE)).fill('40');
  await finishSquats(app);
  assert.match(await label(app, KNEE), /, neuer Bestwert$/);
  await app.heading(KNEE, 2).locator('xpath=../..').getByText('★ Bestwert').waitFor();
});

appTest('after a reload the block with the next set is open, below the header', async (app) => {
  await start(app);
  await finishSquats(app);
  await folded(app, KNEE).click();
  await app.reload();
  assert.deepEqual(await open(app), [PUSH, ROW]);
  near(await belowHeader(app, PUSH), 8);
});

onBoth('the last set of a block folds it and brings the next one below the header in one movement', async (app) => {
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await still(app);
  const moving = await app.button('Satz 2 abhaken', app.exercise(KNEE)).evaluate((button) => {
    button.click();
    const all = document.getAnimations().filter((a) => a.id === 'block');
    return { longest: Math.round(Math.max(...all.map((a) => a.effect.getComputedTiming().endTime))), ghosts: document.querySelectorAll('.ghost').length };
  });
  assert.deepEqual(moving, { longest: 490, ghosts: 2 }, 'the old card under the row, the old rows over the next card');
  await still(app);
  near(await belowHeader(app, KNEE), 8, 'the finished row stays in view');
  const row = await app.heading(KNEE, 2).evaluate((el) => el.closest('article').getBoundingClientRect().bottom);
  const next = await app.heading(PUSH, 2).evaluate((el) => el.closest('article').getBoundingClientRect().top);
  near(next - row, 12, 'the next block right below it');
  assert.equal(await app.page.locator('.ghost, [style]:not(.progress i)').count(), 0);
});

// What is seen of the blocks and buttons, and of the names in them: clipped as their surfaces are.
const PLACES = () => [...document.querySelectorAll('.workout-head, main > .block, main > .btn, main .block > .exercise:first-of-type h2')]
  .filter((el) => !el.closest('.ghost'))
  .map((el) => {
    const { top, bottom, left } = el.getBoundingClientRect();
    const cut = Number(getComputedStyle(el).clipPath.match(/^inset\([-\d.]+px [-\d.]+px ([\d.]+)px/)?.[1] ?? 0);
    const card = el.querySelector(':scope > .ghost.card');
    const clip = card && Number(getComputedStyle(card).clipPath.match(/^inset\([-\d.]+px [-\d.]+px ([\d.]+)px/)?.[1] ?? 0);
    const name = el.matches('.block') ? el.querySelector('h2').textContent : el.textContent;
    // A folding card is as high as what is left of its old surface.
    return [`${el.tagName} ${name}`, Math.round(top), Math.round(card ? top + card.offsetHeight - clip : bottom - cut), Math.round(left)];
  });
// Ticks and holds every movement in its first frame.
const tickAndHold = (button) => {
  button.click();
  window.__held = document.getAnimations().filter((a) => !a.effect.target.matches('.rest-bar'));
  for (const animation of window.__held) animation.pause();
  for (const animation of window.__held) animation.currentTime = 0;
};

onBoth('the page is laid out and scrolled once; what moves then does so from where it was', async (app) => {
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await still(app);
  const button = app.button('Satz 2 abhaken', app.exercise(KNEE));
  await button.scrollIntoViewIfNeeded();
  const before = await app.page.evaluate(PLACES);
  await app.tapsCount();
  await button.evaluate(tickAndHold);
  const first = await app.page.evaluate(PLACES);
  for (const [name, top, bottom, left] of first) {
    const was = before.find(([n]) => n === name);
    if (!was || was[1] > 900) continue; // out of view
    near(top, was[1], `${name}: top`);
    // The rows of the folded superset are one card before and after; an open card ends where it did.
    if (!name.startsWith('H2') && bottom < 900) near(bottom, was[2], `${name}: bottom`);
    if (name.startsWith('H2') && name !== `H2 ${KNEE}`) near(left, was[3], `${name}: left`);
  }
  const animated = await app.page.evaluate(() => [...new Set(window.__held
    .flatMap((a) => a.effect.getKeyframes().flatMap((frame) => Object.keys(frame))))]
    .filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key)));
  assert.ok(!animated.includes('height'), `animated: ${animated}`);
  const scrolled = await app.scrollTop();
  await app.page.evaluate(() => {
    window.__scrolls = 0;
    document.getElementById('main').addEventListener('scroll', () => { window.__scrolls += 1; });
  });
  await app.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await app.page.evaluate(() => { window.__scrolls = 0; for (const a of window.__held) a.play(); });
  await still(app);
  assert.equal(await app.scrollTop(), scrolled, 'the scroll is where it ends from the first frame on');
  assert.equal(await app.page.evaluate(() => window.__scrolls), 0);
  assert.equal(await app.page.locator('.ghost, main [style]:not(.progress i)').count(), 0);
  assert.deepEqual(await app.page.evaluate(() => [...document.querySelectorAll('.workout-head, main > *, main h2')]
    .filter((el) => getComputedStyle(el).transform !== 'none' || getComputedStyle(el).clipPath !== 'none').map((el) => el.tagName)), []);
});

appTest('a change during a change goes on from what is seen', async (app) => {
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await still(app);
  const button = app.button('Satz 2 abhaken', app.exercise(KNEE));
  await button.scrollIntoViewIfNeeded();
  await app.tapsCount();
  await button.evaluate(tickAndHold);
  // Held while the finished card folds and before the next one starts to open.
  await app.page.evaluate(() => { for (const a of window.__held) a.currentTime = 120; });
  const before = await app.page.evaluate(PLACES);
  await app.tapsCount();
  await folded(app, KNEE).evaluate(tickAndHold);
  const first = await app.page.evaluate(PLACES);
  for (const [name, top, bottom] of first) {
    const was = before.find(([n]) => n === name);
    if (!was || was[1] > 900 || name.startsWith('H2')) continue;
    near(top, was[1], `${name}: top`);
    if (bottom < 900) near(bottom, was[2], `${name}: bottom`);
  }
  await app.page.evaluate(() => { for (const a of window.__held) a.play(); });
  await still(app);
  assert.equal(await app.page.locator('.ghost, main [style]:not(.progress i)').count(), 0);
  assert.deepEqual(await open(app), [KNEE]);
});

/** The squats with all but one set done, and the superset with three exercises behind five warm-ups each. */
async function beforeLongBlock(app) {
  const plan = demoPlan();
  plan.exercises.find((e) => e.id === 'demo-rudern').warmup = 5;
  plan.routines.find((r) => r.id === 'demo-kurz').blocks[1].slots.push({ exerciseId: 'demo-beinpresse' });
  await app.seed({ plan, sessions: [lastWeek()] });
  await app.start('Ganzkörper (kurz)');
  await app.check(KNEE, 'Satz 1');
}
const inView = (app) => app.page.evaluate(() => {
  const set = document.querySelector('.set.next').getBoundingClientRect();
  const main = document.getElementById('main').getBoundingClientRect();
  const head = document.querySelector('.workout-head').getBoundingClientRect();
  return set.top >= head.bottom && set.bottom <= main.bottom;
});

appTest('a long next block still shows its next set below the finished row', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 760 });
  await beforeLongBlock(app);
  await app.check(KNEE, 'Satz 2');
  await still(app);
  near(await belowHeader(app, KNEE), 8);
  assert.ok(await inView(app));
});

appTest('the finished row is left out where it would push the next set out of view', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 410 });
  await beforeLongBlock(app);
  await app.check(KNEE, 'Satz 2');
  await still(app);
  near(await belowHeader(app, PUSH), 8);
  assert.ok(await inView(app));
});

appTest('where the next block is elsewhere it comes below the header by itself', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 500 });
  await start(app);
  await folded(app, PLANK).click();
  await app.check(PLANK, 'Satz 1');
  await still(app);
  assert.deepEqual(await open(app), [KNEE]);
  near(await belowHeader(app, KNEE), 8);
});

appTest('removing an exercise lets the others close the gap', async (app) => {
  await start(app);
  await app.click(`Mehr zu ${KNEE}`);
  await app.click('Übung entfernen', app.dialog());
  await app.page.waitForFunction(() => document.getAnimations().some((a) => a.id === 'glide'));
  await still(app);
  assert.equal(await app.heading(KNEE, 2).count(), 0);
  assert.equal(await app.page.locator('main [style]:not(.progress i)').count(), 0);
  await app.show(PUSH);
  await app.click(`Mehr zu ${PUSH}`);
  const gliding = app.page.waitForFunction(() => document.getAnimations().some((a) => a.id === 'glide'));
  await app.click('Übung entfernen', app.dialog());
  await gliding; // the rest of the superset moves up
});

appTest('a card and the rows in it glide as one, from where they were', async (app) => {
  await start(app);
  const places = () => app.page.evaluate(() => [...document.querySelectorAll('main [data-glide]')]
    .map((el) => [el.querySelector('h2')?.textContent ?? el.textContent, el.tagName, el.getBoundingClientRect().top]));
  await app.click(`Mehr zu ${KNEE}`);
  const button = app.button('Übung entfernen', app.dialog());
  await button.waitFor();
  const before = await places();
  // Held in its first frame: everything that stays is where it was.
  await app.page.evaluate(() => new MutationObserver((_, observer) => {
    const gliding = document.getAnimations().filter((a) => a.id === 'glide');
    if (!gliding.length) return;
    observer.disconnect();
    for (const a of gliding) a.pause();
    window.__gliding = gliding;
  }).observe(document.querySelector('main'), { subtree: true, childList: true }));
  await app.tapsCount();
  await button.click();
  await app.page.waitForFunction(() => window.__gliding);
  const held = await places();
  for (const [name, tag, top] of held) {
    const was = before.find(([n, t]) => n === name && t === tag);
    if (was) near(top, was[2], `${tag} ${name}`);
  }
  await app.page.evaluate(() => window.__gliding.forEach((a) => a.finish()));
});

appTest('a tapped row stays where it is, and the keyboard keeps its place', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 500 });
  await start(app);
  await finishSquats(app);
  await still(app);
  await app.main().evaluate((main) => { main.scrollTop = 0; });
  const top = () => app.heading(KNEE, 2).evaluate((el) => el.closest('section').getBoundingClientRect().top);
  const before = await top();
  await folded(app, KNEE).focus();
  await app.tapsCount();
  await app.page.keyboard.press('Enter');
  await still(app);
  near(await top(), before, 'what opens stays put');
  assert.ok(await app.button(`${KNEE} zuklappen`).evaluate((el) => el === document.activeElement));
  await app.tapsCount();
  await app.page.keyboard.press('Enter');
  await still(app);
  near(await top(), before, 'and so does what folds');
  assert.ok(await folded(app, KNEE).evaluate((el) => el === document.activeElement));
});

appTest('a double tap on the last check of a block hits nothing that moved under the finger', { clock: 'install' }, async (app) => {
  const { page } = app;
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
  await page.clock.runFor(1000);
  const button = app.button('Satz 2 abhaken', app.exercise(KNEE));
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  const at = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(...at);
  await page.getByText('2/7 Sätze').waitFor();
  const checks = app.main().getByRole('button', { name: / abhaken$/ });
  const before = await checks.count();
  // The blocks move in real time.
  await new Promise((done) => setTimeout(done, 600));
  // Where a check of the next block has come to lie.
  const next = await checks.first().boundingBox();
  const there = [next.x + next.width / 2, next.y + next.height / 2];
  await page.mouse.click(...there);
  assert.equal(await checks.count(), before);
  await page.clock.runFor(400);
  await page.mouse.click(...there);
  await page.getByText('3/7 Sätze').waitFor();
});

appTest('„Rückgängig“ opens the block of its sets again', async (app) => {
  await start(app);
  await app.click(`Mehr zu ${KNEE}`);
  await app.click('Satz entfernen', app.dialog());
  await folded(app, PLANK).click();
  await app.click('Rückgängig');
  assert.deepEqual(await open(app), [KNEE]);
  assert.equal((await app.sets(KNEE)).filter((s) => s.startsWith('Satz')).length, 2);
});

appTest('removing the last open set and adding an exercise leave that block open', async (app) => {
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await app.click(`Mehr zu ${KNEE}`);
  await app.click('Satz entfernen', app.dialog());
  assert.deepEqual(await open(app), [KNEE]);
  await app.click('Satz hinzufügen', await app.click(`Mehr zu ${KNEE}`).then(() => app.dialog()));
  assert.deepEqual(await app.highlighted([KNEE]), [`${KNEE}: Aufwärmsatz`]);
  await app.click('Übung hinzufügen');
  await app.click('Neue Übung anlegen', app.dialog());
  await app.field('Name', app.dialog().last()).fill('Wandsitzen');
  await app.click('Anlegen', app.dialog().last());
  await app.heading('Wandsitzen', 2).waitFor();
  assert.equal(await folded(app, 'Wandsitzen').count(), 0);
  assert.deepEqual(await open(app), []);
});

appTest('changing tabs returns to the current block, also from the evaluation of an exercise', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 500 });
  await start(app);
  await app.click(`Mehr zu ${KNEE}`);
  await app.click('Auswertung ansehen', app.dialog());
  await app.heading(KNEE).waitFor();
  assert.equal(await app.page.getByRole('navigation').getByRole('button', { name: 'Training, läuft gerade' }).count(), 1);
  await app.click('Zurück', app.main());
  await app.button('Beenden').waitFor();
  await finishSquats(app);
  await still(app);
  const toEnd = () => app.main().evaluate((main) => { main.scrollTop = main.scrollHeight; });
  const ways = [() => app.tab('Training'), () => app.back(), () => app.click('Zurück', app.main())];
  for (const back of ways) {
    await toEnd();
    await app.click(`Mehr zu ${PUSH}`);
    assert.equal(await app.button('Auswertung ansehen', app.dialog()).count(), 1);
    await app.click('Auswertung ansehen', app.dialog());
    await app.heading(PUSH).waitFor();
    await back();
    await app.button('Beenden').waitFor();
    await still(app);
    near(await belowHeader(app, PUSH), 8);
  }
});

appTest('an exercise without statistics has no way to its evaluation in the menu', async (app) => {
  await start(app);
  await app.show(PLANK);
  await app.click(`Mehr zu ${PLANK}`);
  assert.equal(await app.button('Auswertung ansehen', app.dialog()).count(), 0);
});

const many = () => Array.from({ length: 30 }, (_, i) => training({
  id: `n${i}`, date: daysAgo(i + 1), done: { 'demo-kniebeuge': [[30, 8]], 'demo-rudern': [[15, 9]], 'demo-plank': [[0, 40]] },
}));

onBoth('the other tabs stay where they were left, list and detail', async (app) => {
  await app.page.setViewportSize({ width: 390, height: 400 });
  await app.seed({ sessions: many() });
  await app.tab('Verlauf');
  const old = app.button(/18\.02\.2026/);
  await old.scrollIntoViewIfNeeded();
  const list = await app.scrollTop();
  assert.ok(list > 500);
  await app.tab('Training');
  await app.tab('Verlauf');
  assert.equal(await app.scrollTop(), list);
  await old.click();
  await app.heading('Ganzkörper (kurz)').waitFor();
  await app.main().evaluate((main) => { main.scrollTop = 80; });
  const detail = await app.scrollTop();
  await app.tab('Einstellungen');
  await app.click('Verlauf', app.page.getByRole('navigation')); // the detail is still open
  await app.heading('Ganzkörper (kurz)').waitFor();
  assert.equal(await app.scrollTop(), detail);
  await app.click('Verlauf', app.main());
  await app.heading('Verlauf').waitFor();
  assert.equal(await app.scrollTop(), list);
});

appTest('with reduced motion blocks change at once and end in the same place', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await start(app);
  await app.check(KNEE, 'Satz 1');
  await app.check(KNEE, 'Satz 2');
  assert.deepEqual(await app.page.evaluate(() => document.getAnimations().filter((a) => a.id).map((a) => a.id)), []);
  assert.equal(await app.page.locator('.ghost').count(), 0);
  near(await belowHeader(app, KNEE), 8, 'the finished row');
});

appTest('iPhone: a tick draws when the app is seen again, the last one of a block at once: no app switch there',
  { device: IPHONE }, async (app) => {
    await start(app);
    await app.check(KNEE, 'Satz 1');
    await still(app);
    assert.deepEqual(await app.page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      return document.getAnimations().filter((a) => ['tick', 'pop'].includes(a.id))
        .map((a) => `${a.id} ${a.effect.target.closest('.mark') ? 'mark' : 'row'}`).sort();
    }), ['pop row', 'tick row']);
    await still(app);
    await app.tapsCount();
    const played = await app.button('Satz 2 abhaken', app.exercise(KNEE)).evaluate((button) => {
      button.click();
      return document.getAnimations().filter((a) => ['tick', 'pop'].includes(a.id))
        .map((a) => `${a.id} ${a.effect.target.closest('.mark') ? 'mark' : 'row'}`).sort();
    });
    assert.deepEqual(played, ['pop mark', 'tick mark']);
  });

const remaining = async (app) => (await app.page.locator('#remaining').textContent()).replace(/\u00a0/g, ' ');

appTest('the header says what is left: it counts down, at most by the next set, and starts over at a tick', { clock: 'install' }, async (app) => {
  const { page } = app;
  await app.seed({ sessions: [lastWeek()] });
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 60000));
  await app.start('Ganzkörper (kurz)');
  // 3 min of general warmup and 1230 s of sets; the routine says „ca. 25 Min.“.
  assert.equal(await remaining(app), ' · noch ca. 24 Min.');
  assert.equal(await page.getByLabel('Geschätzte Restzeit').count(), 1);
  assert.equal(await page.locator('.workout-head [aria-live]').count(), 0);
  await page.clock.runFor(60000);
  assert.equal(await remaining(app), ' · noch ca. 23 Min.');
  await page.clock.runFor(600000);
  assert.equal(await remaining(app), ' · noch ca. 20 Min.', 'no more than the warmup and the first set');
  await app.check(KNEE, 'Aufwärmsatz');
  assert.equal(await remaining(app), ' · noch ca. 20 Min.', 'the general warmup is over');
  await app.check(KNEE, 'Satz 1');
  assert.equal(await remaining(app), ' · noch ca. 17 Min.');
  await page.clock.runFor(600000);
  assert.equal(await remaining(app), ' · noch ca. 16 Min.');
  // Not stored: after a reload it counts from then.
  await app.reload();
  assert.equal(await remaining(app), ' · noch ca. 17 Min.');
  for (const [name, set] of [[KNEE, 'Satz 2'], [PUSH, 'Satz 1'], [ROW, 'Satz 1'], [PUSH, 'Satz 2'], [ROW, 'Satz 2'], [PLANK, 'Satz 1']]) {
    await page.clock.runFor(400);
    await app.check(name, set);
  }
  assert.equal(await remaining(app), '');
  assert.equal(await page.getByLabel('Geschätzte Restzeit').and(page.locator('[aria-label=""]')).count(), 0);
  assert.match(await page.getByLabel('Trainingsdauer').textContent(), /^\d+:\d\d$/);
});

onBoth('at 320 px and with large text the header stays two lines, and no time is cut off', async (app) => {
  const { page } = app;
  const plan = demoPlan();
  const long = 'Ganzkörper mit einem wirklich sehr langen Namen';
  plan.routines.find((r) => r.id === 'demo-kurz').name = long;
  await app.seed({ plan, sessions: [lastWeek()] });
  await app.start(long);
  await app.check(ROW, 'Satz 1');
  await app.show(KNEE);
  await still(app); // while the block opens, a picture of its old row lies in it
  for (const [width, size] of [[390, '100%'], [390, '130%'], [320, '100%'], [320, '130%']]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate((fontSize) => { document.documentElement.style.fontSize = fontSize; }, size);
    const at = `${width} px, ${size}`;
    const head = await page.locator('.workout-head').evaluate((header) => {
      const lines = (el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '1'));
      const cut = (el) => el.scrollWidth > el.clientWidth;
      const [name, count, line] = ['h1', '.workout-sets', 'p'].map((s) => header.querySelector(s));
      return {
        oneLine: [name, count, line].every((el) => el.getClientRects().length === 1 && !(lines(el) > 1)),
        name: cut(name), count: cut(count), line: cut(line),
        beside: count.getBoundingClientRect().right <= header.querySelector('button').getBoundingClientRect().left,
      };
    });
    assert.deepEqual(head, { oneLine: true, name: true, count: false, line: false, beside: true }, at);
    assert.equal(await page.locator('.circa').isVisible(), true, at);
    // Where the time ends within each folded line, and how far the line reaches.
    const rows = await page.locator('.fold small').evaluateAll((list) => list.map((small) => {
      const range = document.createRange();
      range.setStart(small.firstChild, 0);
      range.setEnd(small.firstChild, small.textContent.indexOf('Min.') + 4);
      return { text: small.textContent, spare: small.getBoundingClientRect().right - range.getBoundingClientRect().right };
    }));
    assert.equal(rows.length, 3, at);
    for (const { text, spare } of rows) assert.ok(spare >= 14, `${at}: ${text} ${spare}`);
  }
});

appTest('a line too narrow for the remaining time does without „ca.“', { clock: 'install' }, async (app) => {
  const { page } = app;
  await app.seed({ sessions: [lastWeek()] });
  await app.start('Ganzkörper (kurz)');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  await page.clock.fastForward('01:00:00'); // hours make the elapsed time longer
  await page.clock.runFor(2000);
  const circa = page.locator('.circa');
  await circa.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('.workout-head p').evaluate((line) => line.scrollWidth <= line.clientWidth));
  await app.check(KNEE, 'Satz 1'); // a render keeps it that way
  assert.equal(await circa.isVisible(), false);
});
