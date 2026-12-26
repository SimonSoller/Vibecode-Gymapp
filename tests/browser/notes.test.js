// The note fields are as high as their text, in the workout and in the plan editor.
import assert from 'node:assert/strict';
import { onBoth } from './helpers.js';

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
