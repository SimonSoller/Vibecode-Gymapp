// A whole workout: start, sets, suggestions, highlighting, best marks, finishing and discarding.
import assert from 'node:assert/strict';
import { appTest, daysAgo, demoPlan, NOW, onBoth, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const PUSH = 'Liegestütz';
const ROW = 'Kabelrudern';
const PLANK = 'Unterarmstütz';
const SHORT = [KNEE, PUSH, ROW, PLANK];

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

async function startShort(app, sessions = [lastWeek()]) {
  await app.seed({ sessions });
  await app.start('Ganzkörper (kurz)');
}

const open = async (app, exercise, set, index) => {
  await app.show(exercise);
  await app.set(exercise, set, index).click();
};
const value = (app, exercise, label) => app.field(label, app.exercise(exercise)).inputValue();

onBoth('a whole workout: previous values, suggestions, superset order, best mark, summary', async (app) => {
  const { page } = app;
  await app.seed({ sessions: [lastWeek()] });
  await page.getByRole('heading', { name: 'Steigerung steht an' }).waitFor();
  assert.deepEqual(await page.getByRole('listitem').allTextContents(), [KNEE, PLANK]);
  await app.routine(/^Ganzkörper \(kurz\)/).click();
  const bodyweight = app.field('Körpergewicht (kg)');
  assert.equal(await bodyweight.inputValue(), '80');
  await bodyweight.fill('20');
  await app.click('Training starten');
  await page.getByRole('alert').getByText('Das Körpergewicht muss zwischen 30 und 300 kg liegen.').waitFor();
  await app.click('Schließen', page.getByRole('alert'));
  await bodyweight.fill('80');
  await app.click('Training starten');

  await app.heading('Ganzkörper (kurz)').waitFor();
  await page.getByText('0/7 Sätze').waitFor();
  await page.getByText('Supersatz · im Wechsel').waitFor();
  assert.deepEqual(await app.sets(KNEE), [
    'Aufwärmsatz: 15 kg × 5',
    'Aufwärmsatz: 22,5 kg × 3',
    'Satz 1: 30 kg × 10, Ziel RIR 0–1, Vorschlag: 32,5 kg × 7',
    'Satz 2: 30 kg × 10, Ziel RIR 0, Vorschlag: 32,5 kg × 7',
  ]);
  assert.deepEqual(await app.sets(PUSH), [
    'Satz 1: - × 12, Ziel RIR 0–1, Vorschlag: - × 13',
    'Satz 2: - × 11, Ziel RIR 0, Vorschlag: - × 12',
  ]);
  assert.deepEqual(await app.sets(ROW), [
    'Satz 1: 15 kg × 12, Ziel RIR 0–1, Vorschlag: 15 kg × 13',
    'Satz 2: 15 kg × 9, Ziel RIR 0, Vorschlag: 15 kg × 11',
  ]);
  assert.deepEqual(await app.sets(PLANK), ['Satz 1: - × 60 s, Ziel RIR 0, Vorschlag: KG + 2,5 kg × 30 s']);
  assert.match(await app.set(KNEE, 'Satz 1').textContent(), /Vorschlag: 32,5 kg × 7/);

  assert.deepEqual(await app.highlighted(SHORT), ['Kniebeuge: Aufwärmsatz']);
  await app.check(KNEE, 'Aufwärmsatz', 0);
  await page.getByText('0/7 Sätze').waitFor();
  assert.equal(await app.button('Aufwärmsatz wieder öffnen').count(), 1);
  await app.check(KNEE, 'Aufwärmsatz', 0); // the one still open
  assert.deepEqual(await app.highlighted(SHORT), ['Kniebeuge: Satz 1']);

  await open(app, KNEE, 'Satz 1');
  await app.exercise(KNEE).getByText('Ziel 6–10 Wdh · weiter bis RIR 0–1').waitFor();
  await app.exercise(KNEE).getByText('Vorher: 30 kg × 10 @ 1 RIR').waitFor();
  const suggestion = app.button(/^Vorschlag übernehmen: 32,5 kg × 7/);
  assert.match(await suggestion.textContent(), /Steigern: mehr Gewicht/);
  await suggestion.click();
  await open(app, KNEE, 'Satz 1');
  assert.equal(await value(app, KNEE, 'Gewicht (kg)'), '32,5');
  assert.equal(await value(app, KNEE, 'Wiederholungen'), '7');
  assert.match((await app.sets(KNEE))[3], /^Satz 2: 32,5 kg × 7/);
  for (let i = 0; i < 3; i += 1) await app.click('Wiederholungen erhöhen');
  await app.click('RIR 1');
  assert.equal(await app.button('RIR 1').getAttribute('aria-pressed'), 'true');
  await app.check(KNEE, 'Satz 1');
  await page.getByText('1/7 Sätze').waitFor();
  assert.match(await app.set(KNEE, 'Satz 1').textContent(), /32,5 kg × 10 @ 1 RIR.*★ Bestwert/);
  assert.deepEqual(await app.highlighted(SHORT), ['Kniebeuge: Satz 2']);
  await open(app, KNEE, 'Satz 1');
  await page.getByText('★ Neuer Bestwert: Maximalkraft 43,3 kg, Gewicht 32,5 kg').waitFor();
  await open(app, KNEE, 'Satz 1');
  await open(app, KNEE, 'Satz 2');
  await app.field('Wiederholungen').fill('8');
  await app.check(KNEE, 'Satz 2');
  await page.waitForFunction(() => !document.querySelector('.ghost')); // the pictures of the old cards are gone
  assert.equal(await page.getByText('★ Bestwert').count(), 1, 'only the strongest set is marked');

  // In the superset the next set alternates between the two exercises.
  assert.deepEqual(await app.highlighted(SHORT), ['Liegestütz: Satz 1']);
  await app.check(PUSH, 'Satz 1');
  assert.deepEqual(await app.highlighted(SHORT), ['Kabelrudern: Satz 1']);
  await open(app, ROW, 'Satz 1');
  const reps = app.button(/^Vorschlag übernehmen: 15 kg × 13/);
  assert.match(await reps.textContent(), /Erst mehr Wiederholungen, dann mehr Gewicht/);
  await reps.click();
  await app.check(ROW, 'Satz 1');
  assert.deepEqual(await app.highlighted(SHORT), ['Liegestütz: Satz 2']);
  await app.check(PUSH, 'Satz 2');
  assert.deepEqual(await app.highlighted(SHORT), ['Kabelrudern: Satz 2']);
  await app.click('Satz 2 wieder öffnen', app.exercise(PUSH));
  await page.getByText('4/7 Sätze').waitFor();
  await app.check(PUSH, 'Satz 2');

  await app.click('Beenden');
  const ask = page.getByRole('dialog', { name: 'Training beenden?' });
  await ask.getByText('2 Arbeitssätze sind noch offen und werden nicht gespeichert.').waitFor();
  await app.answer('Weiter trainieren');
  await page.getByText('5/7 Sätze').waitFor();
  await app.click('Beenden');
  await app.answer('Beenden');

  await page.getByRole('heading', { name: 'Zusammenfassung' }).waitFor();
  // Numbers hold on to their units with no-break spaces.
  const text = (await app.main().innerText()).replaceAll('\u00a0', ' ');
  assert.match(text, /1\.976 kg\s+Volumen/);
  assert.match(text, /−6 %\s+Volumen zum letzten Mal/);
  assert.match(text, /2\s+neue Bestleistungen/);
  assert.match(text, /★ Kniebeuge: Maximalkraft 43,3 kg, Gewicht 32,5 kg/);
  assert.match(text, /★ Kabelrudern: Maximalkraft 21,5 kg/);
  assert.match(text, /Kniebeuge\s+↗ \+8 %/);
  assert.match(text, /Liegestütz\s+→ gleich/);
  assert.doesNotMatch(text, /Unterarmstütz/, 'the exercise without a done set is not stored');
  assert.match(text, /5 Sätze · 80 kg/);
  // The next workout starts from what was done.
  await app.tab('Training');
  await app.start();
  const next = await app.sets(KNEE);
  assert.match(next[2], /^Satz 1: 32,5 kg × 10, /);
  assert.match(next[3], /^Satz 2: 32,5 kg × 8, /);
  assert.match((await app.sets(ROW))[0], /^Satz 1: 15 kg × 13, /);
});

appTest('buttons and typing change sets; later sets and warm-ups follow; focus and caret stay', async (app) => {
  const { page } = app;
  await startShort(app);
  const knee = app.exercise(KNEE);
  await open(app, KNEE, 'Satz 1');
  await app.click('Gewicht (kg) erhöhen', knee);
  assert.equal(await value(app, KNEE, 'Gewicht (kg)'), '32,5');
  assert.deepEqual((await app.sets(KNEE)).map((s) => s.split(',\u0020Ziel')[0].split(',\u0020Vor')[0]), [
    'Aufwärmsatz: 17,5 kg × 5', 'Aufwärmsatz: 25 kg × 3', 'Satz 1: 32,5 kg × 10', 'Satz 2: 32,5 kg × 10',
  ]);
  await app.click('Gewicht (kg) verringern', knee);
  await app.click('Wiederholungen erhöhen', knee);
  assert.equal(await value(app, KNEE, 'Wiederholungen'), '11');
  await app.click('Wiederholungen verringern', knee);
  await app.click('Wiederholungen verringern', knee);
  assert.equal(await value(app, KNEE, 'Wiederholungen'), '9');

  const weight = app.field('Gewicht (kg)', knee);
  await weight.click(); // selects the whole value
  await weight.pressSequentially('40,5');
  assert.equal(await weight.inputValue(), '40,5');
  await weight.press('Home');
  await weight.press('ArrowRight');
  await weight.press('Delete');
  await weight.pressSequentially('1');
  assert.deepEqual(await weight.evaluate((el) => [el.value, el.selectionStart, el === document.activeElement]),
    ['41,5', 2, true], 'text, caret and focus stay while the page updates');
  assert.match((await app.sets(KNEE))[3], /^Satz 2: 41,5 kg × 10/);
  // Not tidied while typing, so that the next digit lands where it was meant to.
  await weight.fill('');
  await weight.pressSequentially('42.50');
  assert.equal(await weight.inputValue(), '42.50');
  assert.match((await app.sets(KNEE))[3], /^Satz 2: 42,5 kg × 10/);
  await weight.blur();
  assert.equal(await weight.inputValue(), '42,5');
  await weight.fill('41,5');
  const reps = app.field('Wiederholungen', knee);
  await reps.fill('7');
  assert.match((await app.sets(KNEE))[2], /^Satz 1: 41,5 kg × 7/);
  await app.click('RIR 2+', knee);
  assert.match((await app.sets(KNEE))[2], /× 7 @ 2\+ RIR/);
  await app.click('RIR 2+', knee);
  assert.doesNotMatch((await app.sets(KNEE))[2], /@/);

  // A later set with a weight of its own no longer follows.
  await open(app, KNEE, 'Satz 2');
  await app.field('Gewicht (kg)', knee).fill('35');
  await open(app, KNEE, 'Satz 1');
  await app.field('Gewicht (kg)', knee).fill('45');
  assert.match((await app.sets(KNEE))[3], /^Satz 2: 35 kg/);

  // A warm-up changed by hand keeps its value, and so do the others.
  await open(app, KNEE, 'Aufwärmsatz');
  await knee.getByText('Vorschlag aus deinem Arbeitsgewicht, zählt nicht für die Steigerung').waitFor();
  assert.equal(await app.button(/^RIR/, knee).count(), 0);
  await app.field('Gewicht (kg)', knee).fill('12,5');
  const warmups = (await app.sets(KNEE)).slice(1, 2);
  await open(app, KNEE, 'Satz 1');
  await app.field('Gewicht (kg)', knee).fill('50');
  assert.match((await app.sets(KNEE))[0], /^Aufwärmsatz: 12,5 kg/);
  assert.equal((await app.sets(KNEE))[1].split(', ')[0], warmups[0].split(', ')[0], 'the others keep theirs too');
  assert.match((await app.sets(KNEE))[1], /, Vorschlag: /, 'the new value is only offered');

  await open(app, PUSH, 'Satz 1');
  const push = app.exercise(PUSH);
  const extra = app.field('Zusatzgewicht (kg)', push);
  assert.equal(await extra.inputValue(), '');
  assert.equal(await extra.getAttribute('placeholder'), '-');
  assert.ok(await app.button('Zusatzgewicht (kg) verringern', push).isDisabled());
  await app.click('Zusatzgewicht (kg) erhöhen', push);
  assert.equal(await extra.inputValue(), '2,5');
  assert.match((await app.sets(PUSH))[1], /^Satz 2: KG \+ 2,5 kg × 11/);
  await app.click('Zusatzgewicht (kg) verringern', push);
  assert.equal(await extra.inputValue(), '');

  await open(app, PLANK, 'Satz 1');
  await app.click('Sekunden erhöhen');
  assert.equal(await value(app, PLANK, 'Sekunden'), '65');
  assert.equal(await page.getByRole('heading', { name: PLANK }).count(), 1);
});

appTest('a half-typed weight does not pick up other sets', async (app) => {
  await app.seed({ sessions: [training({ id: 'w1', date: daysAgo(7), done: { 'demo-kniebeuge': [[100, 8], [10, 8], [10, 8]] } })] });
  await app.start('Ganzkörper (lang)');
  await open(app, KNEE, 'Satz 1');
  const weight = app.field('Gewicht (kg)', app.exercise(KNEE));
  await weight.click(); // selects the whole value
  await weight.pressSequentially('105'); // passes through 10, the weight of the later sets
  assert.deepEqual((await app.sets(KNEE)).filter((s) => s.startsWith('Satz')).map((s) => s.split(' ×')[0]),
    ['Satz 1: 105 kg', 'Satz 2: 10 kg', 'Satz 3: 10 kg']);
});

appTest('alternative, adding and removing sets, note', async (app) => {
  const { page } = app;
  await startShort(app);
  const choice = page.getByRole('group', { name: 'Alternative wählen' });
  await app.click('Beinpresse', choice);
  assert.deepEqual(await app.sets('Beinpresse'), [
    'Aufwärmsatz: 25 kg × 5', 'Satz 1: 40 kg × 8, Ziel RIR 0–1', 'Satz 2: 40 kg × 8, Ziel RIR 0',
  ]);
  await (await app.note('Beinpresse')).fill('Sitz auf 4');
  await app.click(KNEE, choice);
  assert.equal((await app.sets(KNEE)).length, 4);
  await app.click('Beinpresse', choice);
  assert.equal(await value(app, 'Beinpresse', 'Notiz'), 'Sitz auf 4');

  const menu = async () => {
    await app.click('Mehr zu Beinpresse');
    return app.dialog().last();
  };
  await app.click('Satz hinzufügen', await menu());
  await page.getByText('0/8 Sätze').waitFor();
  assert.equal((await app.sets('Beinpresse'))[3], 'Satz 3: 40 kg × 8, Ziel RIR 0');
  await app.click('Satz entfernen', await menu());
  await app.click('Satz entfernen', await menu());
  await page.getByText('0/6 Sätze').waitFor();
  const last = await menu();
  assert.equal(await app.button('Satz entfernen', last).count(), 0, 'one work set stays');
  await last.getByText('Der letzte Arbeitssatz bleibt.').waitFor();
  await app.click('Abbrechen', last);
  await app.check('Beinpresse', 'Satz 1');
  assert.equal(await choice.count(), 0, 'no switching once a set is done');
});

appTest('a reload in the middle continues the workout, and the clock runs', async (app) => {
  const { page } = app;
  await startShort(app);
  await app.check(KNEE, 'Satz 1');
  await (await app.note(ROW)).fill('enger Griff');
  await open(app, KNEE, 'Satz 2');
  await app.field('Gewicht (kg)', app.exercise(KNEE)).fill('27,5');
  const before = await app.sets(KNEE);
  await page.clock.setFixedTime(new Date(Date.parse(NOW) + 754000));
  await app.reload();
  await app.heading('Ganzkörper (kurz)').waitFor();
  await page.getByText('1/7 Sätze').waitFor();
  assert.equal(await page.getByLabel('Trainingsdauer').textContent(), '12:34');
  assert.deepEqual(await app.sets(KNEE), before.map((s) => s.replace(/(Satz 2: 27,5 kg × 10).*/, '$1, Ziel RIR 0, Vorher: 30 kg × 10 @ 1 RIR')));
  await app.show(ROW);
  assert.equal(await value(app, ROW, 'Notiz'), 'enger Griff');
  await app.tab('Einstellungen');
  await page.getByText('Während eines Trainings kann der Plan nicht geändert werden.').waitFor();
  for (const name of ['Plan bearbeiten', 'Plan importieren']) assert.ok(await app.button(name).isDisabled(), name);
  await app.tab('Training');
  await app.heading('Ganzkörper (kurz)').waitFor();
});

appTest('discarding asks with a delayed button; finishing without a done set offers to discard', async (app) => {
  const { page } = app;
  await startShort(app, []);
  await app.click('Training verwerfen');
  const dialog = page.getByRole('dialog', { name: 'Training verwerfen?' });
  assert.ok(await app.button('Verwerfen', dialog).isDisabled(), 'a double tap must not confirm');
  await app.answer('Abbrechen');
  await app.button('Beenden').waitFor();
  await app.check(KNEE, 'Satz 1');
  await app.click('Training verwerfen');
  await app.answer('Verwerfen');
  await app.button('Training starten').waitFor();
  await app.reload();
  await app.button('Training starten').waitFor();

  await app.start();
  await app.click('Beenden');
  await page.getByRole('dialog', { name: 'Noch nichts erledigt' }).waitFor();
  await app.answer('Weiter trainieren');
  await app.click('Beenden');
  await app.answer('Verwerfen');
  await app.button('Training starten').waitFor();
  await app.tab('Verlauf');
  await page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
});

appTest('„+ Notiz“ shows the field with the focus, which stays until the screen is left', async (app) => {
  await startShort(app);
  await app.show(ROW);
  const row = app.exercise(ROW); // the squat has a note from the plan
  const add = app.button('+ Notiz', row);
  assert.equal(await app.field('Notiz', row).count(), 0);
  assert.ok((await add.boundingBox()).height >= 44);
  await add.click();
  const field = app.field('Notiz', row);
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  const next = app.button(/^Unterarmstütz aufklappen:/); // the block below
  const before = await next.boundingBox();
  await field.blur();
  assert.deepEqual(await next.boundingBox(), before, 'nothing jumps under the next tap');
  await field.fill('eng');
  await field.fill('');
  await open(app, ROW, 'Satz 1');
  await open(app, ROW, 'Satz 1');
  assert.equal(await field.count(), 1, 'kept while the screen stays');
  await app.tab('Verlauf');
  await app.tab('Training');
  await add.waitFor();
  await add.click();
  await field.fill('Stufe 4');
  await app.tab('Verlauf');
  await app.tab('Training');
  assert.equal(await field.inputValue(), 'Stufe 4');
});

appTest('„Beenden“ takes the accent with the last set, in the same place; done rows stay calm', async (app) => {
  await startShort(app);
  const finish = app.button('Beenden');
  const look = (locator) => locator.evaluate((el) => {
    el.getAnimations().forEach((a) => a.finish());
    return getComputedStyle(el).backgroundColor;
  });
  await app.main().evaluate((main) => Promise.all(main.getAnimations().map((a) => a.finished))); // the screen slides in
  const [quiet, box] = [await look(finish), await finish.boundingBox()];
  const open = await look(app.set(KNEE, 'Satz 2'));
  await app.check(KNEE, 'Satz 1');
  assert.equal(await look(app.set(KNEE, 'Satz 1')), open, 'a done row looks like an open one');
  assert.equal(await look(app.button('Satz 1 wieder öffnen', app.exercise(KNEE)).locator('.tick')), 'rgb(154, 230, 0)', 'green, not the accent');
  const boxes = app.main().getByRole('button', { name: /^Satz \d abhaken$/ });
  const left = async () => {
    const [, done, total] = (await app.page.getByText(/\d+\/\d+ Sätze/).textContent()).match(/(\d+)\/(\d+)/);
    return total - done;
  };
  while (await left() > 1) await boxes.first().click();
  assert.equal(await look(finish), quiet, 'still one set open');
  await boxes.first().click();
  assert.equal(await look(finish), 'rgb(0, 188, 255)');
  assert.deepEqual(await finish.boundingBox(), box);
});

appTest('the RIR label explains itself in a sheet', async (app) => {
  await startShort(app);
  await open(app, KNEE, 'Satz 1');
  const help = app.button('RIR erklären', app.exercise(KNEE));
  const size = await help.boundingBox();
  assert.ok(size.height >= 44 && size.width >= 44 && size.width < 90, JSON.stringify(size));
  await help.click();
  const sheet = app.page.getByRole('dialog', { name: 'RIR', exact: true });
  await sheet.getByText(/Reps in Reserve/).waitFor();
  assert.deepEqual(await sheet.getByRole('listitem').allTextContents(), ['0: keine mehr', '1: eine mehr', '2+: zwei oder mehr']);
  await sheet.getByText(/freiwillig/).waitFor();
  await app.answer('Schließen');
  assert.equal(await app.button('RIR 1', app.exercise(KNEE)).getAttribute('aria-pressed'), 'false');
});

appTest('the fields of a set keep their size; where label and control do not fit, the label goes above', async (app) => {
  await startShort(app);
  await open(app, KNEE, 'Satz 1');
  const place = (n = 0) => app.page.locator('.set.open .stepper').nth(n).evaluate((el) => {
    const box = (selector) => el.querySelector(selector).getBoundingClientRect();
    const [label, minus, number, plus] = ['.stepper-label', '.step:first-of-type', '.number', '.step:last-of-type'].map(box);
    const inside = plus.right <= el.getBoundingClientRect().right + 0.5;
    return { above: label.bottom <= minus.top + 0.5, inside, small: minus.width < 56 || plus.width < 56 || minus.height < 48 || number.width < 72 };
  });
  await app.page.setViewportSize({ width: 390, height: 700 });
  assert.deepEqual(await place(), { above: false, inside: true, small: false });
  await app.page.setViewportSize({ width: 320, height: 700 });
  assert.deepEqual(await place(), { above: true, inside: true, small: false });
  await app.page.setViewportSize({ width: 390, height: 700 });
  await app.page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  // A name of two words stands on two lines beside the capsule; a long word goes above it, whole.
  assert.deepEqual(await place(0), { above: false, inside: true, small: false });
  assert.deepEqual(await place(1), { above: true, inside: true, small: false });
});

appTest('the chevron of a reopened exercise stays beside its name at 320 px', async (app) => {
  const plan = demoPlan();
  plan.exercises.find((e) => e.name === KNEE).name = 'Kniebeuge mit der Langhantel im Nacken';
  await app.seed({ plan });
  await app.page.setViewportSize({ width: 320, height: 700 });
  await app.start('Ganzkörper (kurz)');
  const name = 'Kniebeuge mit der Langhantel im Nacken';
  await app.check(name, 'Satz 1');
  await app.check(name, 'Satz 2');
  await app.show(name);
  const heading = app.heading(name, 2);
  await app.button(`${name} zuklappen`).waitFor();
  const { height, line, fits } = await heading.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    return { height: el.getBoundingClientRect().height, line: text.height, fits: el.scrollWidth <= el.clientWidth };
  });
  assert.ok(height <= line + 4 && fits, `${height} for ${line}`);
});

appTest('the head of the workout stays two lines on a narrow phone with a large font', async (app) => {
  await startShort(app);
  await app.page.setViewportSize({ width: 320, height: 700 });
  await app.page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  const rows = await app.page.locator('.workout-head h1, .workout-head p').evaluateAll((list) => list.map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return [new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, el.scrollWidth <= el.clientWidth || el.tagName === 'H1'];
  }));
  assert.deepEqual(rows, [[1, true], [1, true]]);
});
