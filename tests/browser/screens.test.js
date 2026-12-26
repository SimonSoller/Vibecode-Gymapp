// Finding one's way: the months of the history, the two parts of the evaluation, the ways between trainings,
// exercises and the plan, the bar with the back button, and rows that glide.
import assert from 'node:assert/strict';
import { appTest, daysAgo, onBoth, training } from './helpers.js';

const KNEE = 'Kniebeuge';
const SHORT = 'Ganzkörper (kurz)';

const sessions = () => [21, 14, 7].map((days, i) => training({
  id: `s${i}`,
  date: daysAgo(days),
  bodyweight: 80,
  done: { 'demo-kniebeuge': [[30, 10], [30, 9], [30, 8]], 'demo-rudern': [[15, 12]], 'demo-liegestuetz': [[0, 10]] },
}));

const bar = (app) => app.page.getByRole('navigation', { name: 'Bereiche' });
const glides = (app) => app.page.evaluate(() => document.getAnimations().filter((a) => a.id === 'glide').length);
const rested = (app) => app.page.waitForFunction(() => !document.getAnimations().some((a) => a.id === 'glide'));
const top = async (locator) => (await locator.boundingBox()).y;
const scrollTo = (app, y) => app.main().evaluate((main, to) => { main.scrollTop = to; }, y);
const openTraining = async (app, date = /^Fr\., 13\.03\.2026/) => {
  await app.tab('Verlauf');
  await app.button(date).click();
  await app.heading(SHORT).waitFor();
};

appTest('a row names the exercises once, without brackets, and never cuts date and routine', async (app) => {
  const long = training({ id: 'n', date: daysAgo(1), done: { 'demo-kniebeuge': [[30, 8]], 'demo-rudern': [[15, 12]] } });
  const [first, second] = long.blocks.map((b) => b.slots[0].entry);
  first.exerciseName = 'Beinpresse (Maschine)';
  second.exerciseName = 'Rudern am Kabelzug mit einem sehr langen Namen und noch mehr Wörtern dahinter';
  long.blocks.push(structuredClone(long.blocks[0]));
  long.routineName = 'Eine Routine mit einem Namen, der nicht in die Zeile passt';
  await app.seed({ sessions: [long] });
  await app.page.setViewportSize({ width: 320, height: 700 });
  await app.tab('Verlauf');
  const row = app.trainings();
  const text = (await row.innerText()).replace(/\s+/g, ' ');
  assert.match(text, /^Do\., 19\.03\. · Eine Routine .* 45 min · 3 Sätze · Beinpresse, Rudern am/);
  assert.doesNotMatch(text, /Maschine|Uhr|Beinpresse.*Beinpresse/);
  assert.match(await row.getAttribute('aria-label'), /^Do\., 19\.03\.2026, Eine Routine .* passt, 45 min · 3 Sätze, Beinpresse \(Maschine\), Rudern .* dahinter$/);
  const lines = await row.evaluate((el) => [...el.querySelector('.stat-text').children].map((part) => (
    Math.round(part.getBoundingClientRect().height / parseFloat(getComputedStyle(part).lineHeight)))));
  assert.ok(lines[0] >= 2 && lines[1] === 2, String(lines));
  assert.ok(await row.locator('strong').evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && getComputedStyle(el).overflow === 'visible'));
  assert.equal(await app.main().evaluate((main) => main.scrollWidth - main.clientWidth), 0);
});

appTest('a routine name of ordinary length is not cut, also on a narrow phone', async (app) => {
  const session = training({ id: 'o', date: daysAgo(1), done: { 'demo-kniebeuge': [[30, 8]] } });
  session.routineName = 'Oberkörper und Rumpf lang';
  await app.seed({ sessions: [session] });
  await app.tab('Verlauf');
  for (const width of [320, 390]) {
    await app.page.setViewportSize({ width, height: 700 });
    const name = app.trainings().locator('strong');
    assert.equal(await name.innerText(), 'Do., 19.03. · Oberkörper und Rumpf lang');
    assert.ok(await name.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth), `cut at ${width} px`);
  }
});

appTest('the evaluation has two parts, and the choice stays', async (app) => {
  await app.seed({ sessions: sessions() });
  await app.tab('Auswertung');
  const figure = app.page.getByRole('img', { name: /^Körperfigur/ });
  const parts = app.page.getByRole('group', { name: 'Ansicht wählen' });
  const pressed = (name) => app.button(name, parts).getAttribute('aria-pressed');
  assert.equal(await pressed('Übungen'), 'true');
  assert.equal(await figure.count(), 0);
  await app.click('Muskeln', parts);
  await figure.waitFor();
  assert.equal(await app.button(/^Kniebeuge /).count(), 0);
  await app.tab('Verlauf');
  await app.click('Auswertung', bar(app));
  assert.equal(await pressed('Muskeln'), 'true');
  await app.click('Übungen', parts);
  await app.button(/^Kniebeuge /).click();
  await app.click('Auswertung', app.main());
  assert.equal(await pressed('Übungen'), 'true');
});

onBoth('from a training to an exercise and back to the same place', async (app) => {
  await app.seed({ sessions: sessions() });
  await openTraining(app);
  const row = app.button(/^Kabelrudern .*›?$/);
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const scrolled = await app.scrollTop();
  assert.ok(scrolled > 100);
  await row.click();
  await app.heading('Kabelrudern').waitFor();
  await app.click('Zurück', app.main());
  await app.heading(SHORT).waitFor();
  assert.equal(await app.scrollTop(), scrolled);
  assert.equal(await app.button('Verlauf', app.main()).count(), 1);

  // The heading of an exercise leads there too, and the system's gesture back.
  await app.button('Liegestütz', app.heading('Liegestütz', 2)).click();
  await app.heading('Liegestütz').waitFor();
  await app.button('Zurück', app.main()).waitFor();
  await app.back();
  await app.heading(SHORT).waitFor();
});

appTest('from an exercise to a training and back; further levels keep their way', async (app) => {
  await app.seed({ sessions: sessions() });
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await app.button('Auswertung', app.main()).waitFor();
  await app.button(/^06\.03\.2026/).click();
  await app.heading(SHORT).waitFor();
  await app.button('Zurück', app.main()).waitFor();
  await app.button('Kabelrudern', app.heading('Kabelrudern', 2)).click();
  await app.heading('Kabelrudern').waitFor();
  await app.click('Zurück', app.main());
  await app.heading(SHORT).waitFor();
  await app.click('Zurück', app.main());
  await app.heading(KNEE).waitFor();
  await app.click('Auswertung', app.main());
  await app.heading('Auswertung').waitFor();
});

appTest('without the screen it came from, back goes one level up', async (app) => {
  await app.seed({ sessions: sessions() });
  await openTraining(app);
  await app.button('Kniebeuge', app.heading(KNEE, 2)).click();
  await app.button('Zurück', app.main()).waitFor();
  await app.tab('Einstellungen');
  await app.click('Alle Trainings löschen');
  await app.answer('Weiter');
  await app.answer('Endgültig löschen');
  await app.tab('Verlauf');
  await app.page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
});

appTest('the plan can be edited from the start screen, and back leads there', async (app) => {
  await app.seed();
  const edit = app.button('Plan bearbeiten');
  assert.ok((await edit.boundingBox()).height >= 44);
  assert.equal(await edit.innerText(), 'Plan bearbeiten');
  await edit.click();
  await app.heading('Plan bearbeiten').waitFor();
  await app.button(/^Ganzkörper \(kurz\)/).click();
  await app.click('Plan', app.main());
  await app.click('Zurück', app.main());
  await app.heading('Training').waitFor();
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.click('Einstellungen', app.main());
  await app.heading('Einstellungen').waitFor();
});

onBoth('the back button stays at the top and then names the screen', async (app) => {
  await app.seed({ sessions: sessions() });
  await openTraining(app);
  const back = app.button('Verlauf', app.main());
  const title = app.page.locator('.back-title');
  assert.equal(await title.isVisible(), false);
  assert.equal(await title.getAttribute('aria-hidden'), 'true');
  const at = await top(back);
  await scrollTo(app, 500);
  await title.waitFor({ state: 'visible' });
  assert.equal(await title.getAttribute('data-title'), SHORT);
  assert.equal(await top(back), at);
  assert.equal(await app.heading().count(), 1);
  // What is brought into view stays below the bar.
  const set = app.button(/^Satz 2 bearbeiten/).first();
  await set.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const barBottom = await app.page.locator('.back-bar').evaluate((el) => el.getBoundingClientRect().bottom);
  assert.ok(await top(set) >= barBottom, 'not under the bar');
  await scrollTo(app, 0);
  await title.waitFor({ state: 'hidden' });
});

const lang = async (app) => {
  await app.seed();
  await app.tab('Einstellungen');
  await app.click('Plan bearbeiten');
  await app.button(/^Ganzkörper \(lang\)/).click();
  await app.heading('Ganzkörper (lang)').waitFor();
};
const act = async (app, exercise, action) => {
  await app.click(`${exercise}: Aktionen`);
  await app.click(action, app.page.getByRole('dialog', { name: exercise, exact: true }));
};
const row = (app, name) => app.button(`${name}: Aktionen`);

appTest('rows of the plan glide when moved, split, joined and removed, and stay in view', async (app) => {
  await lang(app);
  await app.page.setViewportSize({ width: 390, height: 420 });
  await act(app, KNEE, 'Nach unten');
  assert.ok(await glides(app) >= 2);
  await rested(app);
  assert.ok(await top(row(app, KNEE)) > await top(row(app, 'Klimmzug mit Unterstützung')));
  for (let i = 0; i < 3; i += 1) await act(app, KNEE, 'Nach unten');
  await rested(app);
  const box = await row(app, KNEE).boundingBox();
  const bottom = await app.main().evaluate((main) => main.getBoundingClientRect().bottom);
  assert.ok(box.y > 0 && box.y + box.height <= bottom, 'the moved row is in view');
  await act(app, 'Unterarmstütz', 'Mit voriger Übung als Supersatz');
  assert.ok(await glides(app) > 0);
  await act(app, 'Unterarmstütz', 'Supersatz trennen'); // while it still moves
  await act(app, 'Liegestütz', 'Aus Routine entfernen');
  assert.ok(await glides(app) > 0);
  await rested(app);
  assert.equal(await row(app, 'Liegestütz').count(), 0);
  assert.equal(await app.page.locator('main [style]').count(), 0);
});

appTest('after deleting a set the following rows close the gap', async (app) => {
  await app.seed({ sessions: sessions() });
  await openTraining(app);
  await app.button(/^Satz 1 bearbeiten: 30 kg × 10/).click();
  await app.click('Satz löschen');
  await app.page.evaluate(() => {
    const look = () => {
      if (document.getAnimations().some((a) => a.id === 'glide')) window.__glided = true;
      else requestAnimationFrame(look);
    };
    look();
  });
  await app.answer('Löschen');
  await app.page.waitForFunction(() => window.__glided);
  await app.button(/^Satz 1 bearbeiten: 30 kg × 9/).click(); // taps work while they move
  await app.button(/^Satz 1 schließen/).waitFor();
});

appTest('with reduced motion no row glides', async (app) => {
  await app.page.emulateMedia({ reducedMotion: 'reduce' });
  await lang(app);
  await act(app, KNEE, 'Nach unten');
  assert.equal(await glides(app), 0);
  assert.ok(await top(row(app, KNEE)) > await top(row(app, 'Klimmzug mit Unterstützung')));
});

appTest('the figure cross-fades its colours, but not when it appears', async (app) => {
  await app.seed({ sessions: [training({ id: 'f', date: daysAgo(60), done: { 'demo-kniebeuge': [[30, 8]] } })] });
  await app.tab('Auswertung');
  await app.click('Muskeln');
  const fading = () => app.page.evaluate(() => document.getAnimations().filter((a) => a.transitionProperty === 'fill').length);
  assert.equal(await fading(), 0);
  await app.click('Gesamt');
  assert.ok(await fading() > 0);
  await app.click('Übungen');
  await app.button(/^Kniebeuge /).click();
  assert.equal(await fading(), 0);
  await app.click('Ändern');
  await app.click('Waden: aus');
  await app.page.waitForFunction(() => document.getAnimations().some((a) => a.transitionProperty === 'fill'));
});

