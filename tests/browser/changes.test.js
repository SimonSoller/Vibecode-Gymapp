// Changing a running workout: other exercises, warm-ups, removing. The routines stay as they are.
import assert from 'node:assert/strict';
import { appTest, daysAgo, training } from './helpers.js';

// Last week's training also held an exercise the plan does not have.
function history() {
  const session = training({ id: 'h1', date: daysAgo(7), done: { 'demo-kniebeuge': [[30, 10, 1], [30, 10, 1]] } });
  const old = structuredClone(session.blocks[0]);
  Object.assign(old.slots[0], { options: ['probe-heben'] });
  Object.assign(old.slots[0].entry, { exerciseId: 'probe-heben', exerciseName: 'Nackenheben', range: [8, 12], restSeconds: 90 });
  for (const set of old.slots[0].entry.sets) Object.assign(set, { weight: 22, value: 11 });
  session.blocks.push(old);
  return [session];
}

async function started(app) {
  await app.seed({ sessions: history() });
  await app.start('Ganzkörper (kurz)');
}

const menu = async (app, exercise) => {
  await app.show(exercise);
  await app.click(`Mehr zu ${exercise}`);
  return app.page.getByRole('dialog', { name: exercise, exact: true });
};
const entries = async (dialog) => (await dialog.getByRole('button').allTextContents())
  .map((text) => text.replace('Zum Beispiel, wenn das Gerät besetzt ist', ''));
const pick = (app, title) => app.page.getByRole('dialog', { name: title });
const names = (app) => app.main().getByRole('heading', { level: 2 }).allTextContents();

appTest('an exercise from history and a new one are added; routines stay, values come back', async (app) => {
  const { page } = app;
  await started(app);
  await app.click('Übung hinzufügen');
  const picker = pick(app, 'Übung hinzufügen');
  await picker.getByRole('button', { name: /^Nackenheben zuletzt 13\.03\./ }).waitFor();
  assert.equal(await picker.getByRole('button', { name: /^Kniebeuge/ }).count(), 0, 'already in the workout');
  await app.field('Übung suchen', picker).fill('Kniebeuge');
  await picker.getByText('„Kniebeuge“ ist schon dabei.').waitFor();
  await app.field('Übung suchen', picker).fill('heben nacken');
  await app.click(/^Nackenheben/, picker);
  assert.deepEqual(await app.sets('Nackenheben'), [
    'Satz 1: 22 kg × 11, Ziel RIR 0–1, Vorschlag: 22 kg × 12',
    'Satz 2: 22 kg × 11, Ziel RIR 0, Vorschlag: 22 kg × 12',
  ]);

  await app.click('Übung hinzufügen');
  await app.field('Übung suchen', picker).fill('Wandsitzen');
  await app.click('„Wandsitzen“ neu anlegen', picker);
  const create = pick(app, 'Neue Übung');
  assert.equal(await app.field('Name', create).inputValue(), 'Wandsitzen');
  await app.field('Name', create).fill('  ');
  await app.click('Anlegen', create);
  await create.getByRole('alert').getByText('Der Name darf nicht leer sein.').waitFor();
  await app.field('Name', create).fill('Wandsitzen');
  await app.click(/^Körpergewicht/, create);
  await app.click('Sekunden', create);
  await app.click('Anlegen', create);
  assert.deepEqual(await app.sets('Wandsitzen'), [
    'Satz 1: - × 30 s, Ziel RIR 0–1', 'Satz 2: - × 30 s, Ziel RIR 0–1', 'Satz 3: - × 30 s, Ziel RIR 0',
  ]);
  assert.deepEqual(await names(app), ['Kniebeuge', 'Liegestütz', 'Kabelrudern', 'Unterarmstütz', 'Nackenheben', 'Wandsitzen']);

  await app.set('Wandsitzen', 'Satz 1').click();
  await app.field('Sekunden').fill('45');
  await app.check('Wandsitzen', 'Satz 1');
  await app.check('Nackenheben', 'Satz 1');
  await app.click('Beenden');
  await app.answer('Beenden');
  await page.getByRole('heading', { name: 'Zusammenfassung' }).waitFor();

  await app.tab('Training');
  await app.start();
  assert.deepEqual(await names(app), ['Kniebeuge', 'Liegestütz', 'Kabelrudern', 'Unterarmstütz'], 'the routine is unchanged');
  await app.click('Übung hinzufügen');
  await app.click(/^Wandsitzen zuletzt 20\.03\./, picker);
  assert.equal((await app.sets('Wandsitzen'))[0].split(',')[0], 'Satz 1: - × 45 s');
  await app.click('Training verwerfen');
  await app.answer('Verwerfen');
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await page.getByText('Alle Übungen im Plan (9)').waitFor();
});

appTest('another exercise can be taken until a set is done; the former one stays selectable', async (app) => {
  await started(app);
  let dialog = await menu(app, 'Kniebeuge');
  await app.click(/^Andere Übung nehmen/, dialog);
  await app.click(/^Bizepscurl/, pick(app, 'Andere Übung nehmen'));
  await app.page.getByRole('heading', { name: 'Bizepscurl' }).waitFor();
  assert.deepEqual(await names(app), ['Bizepscurl', 'Liegestütz', 'Kabelrudern', 'Unterarmstütz']);
  const choice = app.page.getByRole('group', { name: 'Alternative wählen' });
  assert.deepEqual(await choice.getByRole('button').allTextContents(), ['Kniebeuge', 'Beinpresse', 'Bizepscurl']);
  await app.click('Kniebeuge', choice);
  await app.check('Kniebeuge', 'Satz 1');
  dialog = await menu(app, 'Kniebeuge');
  assert.deepEqual(await entries(dialog), ['Auswertung ansehen', 'Satz hinzufügen', 'Satz entfernen', 'Abbrechen']);
  await dialog.getByText('Übung und Aufwärmsätze ändern geht nur vor dem ersten Satz.', { exact: true }).waitFor();
  await app.click('Abbrechen', dialog);
});

appTest('warm-up sets are added and removed and recomputed', async (app) => {
  await started(app);
  const warmups = async () => (await app.sets('Kniebeuge')).filter((s) => s.startsWith('Aufwärm')).map((s) => s.slice(13));
  const act = async (label) => app.click(label, await menu(app, 'Kniebeuge'));
  assert.deepEqual(await warmups(), ['15 kg × 5', '22,5 kg × 3']);
  await act(/^Aufwärmsatz hinzufügen/);
  assert.deepEqual(await warmups(), ['12,5 kg × 8', '17,5 kg × 5', '25 kg × 3']);
  await act(/^Aufwärmsatz hinzufügen/);
  await act(/^Aufwärmsatz hinzufügen/);
  assert.equal((await warmups()).length, 5);
  let dialog = await menu(app, 'Kniebeuge');
  assert.equal(await app.button(/^Aufwärmsatz hinzufügen/, dialog).count(), 0);
  await dialog.getByText('Mehr als 5 Aufwärmsätze gehen nicht.', { exact: true }).waitFor();
  await app.click('Abbrechen', dialog);
  for (let i = 0; i < 4; i += 1) await act('Aufwärmsatz entfernen');
  assert.deepEqual(await warmups(), ['17,5 kg × 5']);
  await act('Aufwärmsatz entfernen');
  assert.deepEqual(await warmups(), []);
  dialog = await menu(app, 'Kniebeuge');
  assert.equal(await app.button('Aufwärmsatz entfernen', dialog).count(), 0);
  await app.click('Abbrechen', dialog);
});

appTest('removing an exercise asks only if something was entered; the last one stays', async (app) => {
  await started(app);
  await (await app.note('Kabelrudern')).fill('langsam'); // kept in the plan: nothing to lose, no question
  await app.set('Liegestütz', 'Satz 1').click();
  await app.click('Wiederholungen erhöhen', app.exercise('Liegestütz'));
  await app.click(/^Übung entfernen/, await menu(app, 'Kabelrudern'));
  assert.deepEqual(await names(app), ['Kniebeuge', 'Liegestütz', 'Unterarmstütz'], 'only a note: no question');
  await app.click(/^Übung entfernen/, await menu(app, 'Liegestütz'));
  const ask = app.page.getByRole('dialog', { name: 'Übung entfernen?' });
  await ask.getByText('Deine Eingaben bei „Liegestütz“ gehen verloren.').waitFor();
  await app.answer('Abbrechen');
  assert.equal((await names(app)).length, 3);
  await app.click(/^Übung entfernen/, await menu(app, 'Liegestütz'));
  await app.answer('Entfernen');
  await app.page.getByRole('heading', { name: 'Liegestütz' }).waitFor({ state: 'detached' });
  await app.click(/^Übung entfernen/, await menu(app, 'Unterarmstütz'));
  await app.reload();
  assert.deepEqual(await names(app), ['Kniebeuge']);
  const dialog = await menu(app, 'Kniebeuge');
  assert.equal(await app.button(/^Übung entfernen/, dialog).count(), 0);
  await dialog.getByText('Die einzige Übung im Training bleibt.', { exact: true }).waitFor();
  await app.click('Abbrechen', dialog);
});

appTest('the menu starts with adding and removing sets and has no line while all is possible', async (app) => {
  await started(app);
  // Alone and in the superset.
  for (const name of ['Kniebeuge', 'Liegestütz', 'Kabelrudern']) {
    const dialog = await menu(app, name);
    let list = await entries(dialog);
    // Only the squat has been done before.
    assert.equal(list[0] === 'Auswertung ansehen', name === 'Kniebeuge');
    list = list.filter((entry) => entry !== 'Auswertung ansehen');
    assert.deepEqual(list.slice(0, 3), ['Satz hinzufügen', 'Satz entfernen', 'Andere Übung nehmen']);
    assert.ok(list.includes('Übung entfernen'));
    assert.equal(await dialog.getByRole('paragraph').count(), 0);
    await app.click('Abbrechen', dialog);
  }
  assert.equal(await app.button('Satz hinzufügen').count(), 0, 'no longer below the sets');
  await app.check('Liegestütz', 'Satz 1');
  await app.check('Liegestütz', 'Satz 2');
  const dialog = await menu(app, 'Liegestütz');
  assert.deepEqual(await entries(dialog), ['Satz hinzufügen', 'Abbrechen']);
  assert.match(await dialog.getByRole('paragraph').textContent(), /^Abgehakte Sätze bleiben\. /);
  await app.click('Abbrechen', dialog);
});
