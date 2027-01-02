// The note fields are as high as their text, in the workout and in the plan editor.
import assert from 'node:assert/strict';
import { appTest, backupFile, daysAgo, demoPlan, onBoth, training } from './helpers.js';

const THREE = 'Sitz auf Stufe 4\nGriff eng\nlangsam ablassen';
const WRAPS = 'Fersen bleiben am Boden, Knie über den Zehen, Rücken gerade halten. '.repeat(4);

const size = (field) => field.evaluate((el) => ({
  // In layout units: measured while a screen slides in, the float is a hair off.
  height: Math.round(el.getBoundingClientRect().height * 64) / 64,
  fits: el.scrollHeight <= el.clientHeight,
}));

/** The field shows its whole text; returns its height. */
async function shown(field) {
  const { height, fits } = await size(field);
  assert.ok(fits, 'the whole text is visible');
  return height;
}

/** Types, wraps, clears; the field follows. */
async function follows(field) {
  assert.equal(await shown(field), 48);
  await field.fill('');
  await field.pressSequentially('eins\nzwei\ndrei');
  const three = await shown(field);
  assert.ok(three > 48);
  await field.press('Enter');
  assert.ok(await shown(field) > three, 'an empty last line counts');
  await field.fill(WRAPS);
  assert.ok(await shown(field) > 48);
  await field.fill('');
  assert.equal(await shown(field), 48);
}

async function longWord(app, field) {
  await app.page.setViewportSize({ width: 320, height: 700 });
  await field.fill('x'.repeat(300));
  assert.ok(await shown(field) > 48);
  assert.deepEqual(await app.page.evaluate(() => [document.scrollingElement, document.querySelector('main')]
    .filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.tagName)), []);
}

onBoth('the note in the workout grows and shrinks with its text', async (app) => {
  await app.seed();
  await app.start('Ganzkörper (kurz)');
  const note = () => app.field('Notiz', app.exercise('Kniebeuge'));
  await app.note('Kniebeuge');
  await follows(note());
  await note().fill(THREE);
  const height = await shown(note());
  await app.reload();
  assert.equal(await note().inputValue(), THREE);
  assert.equal(await shown(note()), height);
  await longWord(app, note());
});

onBoth('the note in the plan editor grows and shrinks with its text', async (app) => {
  await app.seed();
  const open = async () => {
    await app.tab('Einstellungen');
    await app.click('Plan bearbeiten');
    await app.button(/^Ganzkörper \(kurz\)/).click();
    await app.button(/^Kniebeuge \d/).click();
    await app.unfold('Mehr');
  };
  await open();
  const note = app.field('Notiz');
  await follows(note);
  await note.fill(THREE);
  const height = await shown(note);
  assert.ok(await note.evaluate((el) => el === document.activeElement && el.selectionStart === el.value.length));
  await note.blur();
  assert.equal(await note.inputValue(), THREE);
  assert.equal(await shown(note), height);
  await app.reload();
  await open();
  assert.equal(await note.inputValue(), THREE);
  assert.equal(await shown(note), height);
  await longWord(app, note);
});

const SQUAT = 'Kniebeuge';
const add = (app, exercise = SQUAT) => app.button('+ Notiz', app.exercise(exercise));
const field = (app, exercise = SQUAT) => app.field('Notiz', app.exercise(exercise));
const value = async (app) => (await app.note(SQUAT)).inputValue();

async function started(app, seed) {
  await app.seed(seed);
  await app.start('Ganzkörper (kurz)');
  await app.show(SQUAT);
}

async function discard(app) {
  await app.click('Training verwerfen');
  await app.answer('Verwerfen');
}

// A superset of two exercises without a note: what is below the first one's field moves when it folds.
const UPPER = 'Liegestütz';
const LOWER = 'Kabelrudern';

onBoth('an empty note field folds when left, one with text stays', async (app) => {
  await started(app);
  await app.show(UPPER);
  await add(app, UPPER).click();
  const note = field(app, UPPER);
  assert.ok(await note.evaluate((el) => el === document.activeElement), 'focused by the tap');
  await note.blur();
  await add(app, UPPER).waitFor();
  await add(app, UPPER).click();
  await note.fill('  \n ');
  await note.blur();
  await add(app, UPPER).waitFor();
  await add(app, UPPER).click();
  assert.equal(await note.inputValue(), '');
  await note.fill('tief');
  await note.blur();
  await app.page.waitForTimeout(100);
  assert.equal(await note.inputValue(), 'tief');
  // Emptied, it stays while in use and folds afterwards. The keyboard moves on and keeps the focus.
  await note.fill('');
  await app.page.waitForTimeout(100);
  await note.press('Tab');
  await add(app, UPPER).waitFor();
  assert.match(await app.page.evaluate(() => document.activeElement.textContent + document.activeElement.ariaLabel),
    /\+ Notiz|Kabelrudern/, 'the focus stays where it went');
});

for (const way of ['tap', 'click', 'held click']) {
  onBoth(`a ${way} below an empty note field counts at the first try`, async (app) => {
    await started(app);
    await app.show(UPPER);
    const use = async (target) => {
      await add(app, UPPER).click();
      await target.scrollIntoViewIfNeeded();
      await app.tapsCount();
      if (way === 'tap') await target.tap();
      else if (way === 'click') await target.click();
      else {
        const box = await target.boundingBox();
        await app.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await app.page.mouse.down();
        await app.page.waitForTimeout(150);
        await app.page.mouse.up();
      }
      await add(app, UPPER).waitFor();
    };
    const lower = app.exercise(LOWER);
    await use(app.button('Satz 1 abhaken', lower));
    await app.button('Satz 1 wieder öffnen', lower).waitFor();
    // Another field below: it keeps the focus.
    await add(app, LOWER).click();
    await field(app, LOWER).fill('eng');
    await use(field(app, LOWER));
    assert.ok(await field(app, LOWER).evaluate((el) => el === document.activeElement));
    await use(app.button(`Mehr zu ${LOWER}`));
    await app.page.getByRole('dialog', { name: LOWER, exact: true }).waitFor();
  });
}

onBoth('a note is kept for good: after a reload and a discarded training; emptied it stays empty', async (app) => {
  await started(app);
  await (await app.note(SQUAT)).fill('Stufe 4');
  await app.reload(); // the field was never left
  assert.equal(await value(app), 'Stufe 4');
  await discard(app);
  await app.reload();
  await app.start('Ganzkörper (kurz)');
  assert.equal(await value(app), 'Stufe 4');
  await field(app).fill('');
  await discard(app);
  await app.start('Ganzkörper (kurz)');
  await app.show(SQUAT);
  await add(app).waitFor();
});

appTest('an imported plan wins over the notes typed before', async (app) => {
  await started(app);
  await (await app.note(SQUAT)).fill('aus dem Training');
  await app.check(SQUAT, 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');
  const plan = demoPlan();
  plan.exercises.find((e) => e.name === SQUAT).note = 'aus der Datei';
  await app.tab('Einstellungen');
  await app.chooseFile('Plan importieren', 'plan.json', plan);
  await app.answer('Ersetzen');
  await app.reload();
  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  assert.equal(await value(app), 'aus der Datei');
});

appTest('notes that lived only in the trainings are taken into the plan once', async (app) => {
  await app.seed({ sessions: [training({ id: 'n1', date: daysAgo(7), done: { 'demo-kniebeuge': [[30, 10, 1]] }, notes: { 'demo-kniebeuge': 'alte Notiz' } })] });
  // As the former version left it: no mark that this has happened.
  await app.page.evaluate(() => new Promise((done) => {
    indexedDB.open('workout-tracker').onsuccess = (e) => {
      const tx = e.target.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete('notesTaken');
      tx.oncomplete = done;
    };
  }));
  await app.reload();
  await app.start('Ganzkörper (kurz)');
  assert.equal(await value(app), 'alte Notiz');
  await field(app).fill('');
  await discard(app);
  await app.reload();
  await app.start('Ganzkörper (kurz)');
  await app.show(SQUAT);
  await add(app).waitFor();
});

appTest('restoring an older backup takes the notes of its trainings into the plan', async (app) => {
  const session = training({ id: 'n1', date: daysAgo(7), done: { 'demo-kniebeuge': [[30, 10, 1]] }, notes: { 'demo-kniebeuge': 'alte Notiz' } });
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', backupFile({ sessions: [session] }));
  await app.answer('Überschreiben');
  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  assert.equal(await value(app), 'alte Notiz');
});
