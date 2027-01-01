// Evaluation and history of finished trainings, with numbers worked out by hand.
import assert from 'node:assert/strict';
import { appTest, daysAgo, onBoth, training } from './helpers.js';

// Friday 20.03.2026 is "today". Kniebeuge, work sets:
//   08.02.: 20×10, 20×10, 10×5   Epley 20 × (1 + 10/30) = 26.67 kg, volume 450 kg
//   06.03.: 30×10, 30×8    Epley 40 kg,                     volume 300 + 240 = 540 kg
//   13.03.: 32.5×8, 32.5×6 Epley 32.5 × (1 + 8/30) = 41.17, volume 260 + 195 = 455 kg
// Liegestütz once on 06.03. with 12 and 11 repetitions at 80 kg: 65 % of the body = 52 kg,
//   Epley 52 × (1 + 12/30) = 72.8 kg, volume 52 × 23 = 1196 kg.
const sessions = () => [
  training({ id: 's0', date: daysAgo(40), done: { 'demo-kniebeuge': [[20, 10], [20, 10], [10, 5]] } }),
  training({ id: 's1', date: daysAgo(14), bodyweight: 80, done: { 'demo-kniebeuge': [[30, 10], [30, 8]], 'demo-liegestuetz': [[0, 12], [0, 11]] } }),
  training({ id: 's2', date: daysAgo(7), done: { 'demo-kniebeuge': [[32.5, 8], [32.5, 6]] } }),
];

const stats = async (app, list = sessions()) => {
  await app.seed({ sessions: list });
  await app.tab('Auswertung');
};
const openStats = async (app, name) => {
  await app.button(new RegExp(`^${name} `)).click();
  await app.heading(name).waitFor();
};
const text = (locator) => locator.innerText().then((t) => t.replace(/\s+/g, ' '));

onBoth('the list and the detail of an exercise show the computed numbers', async (app) => {
  const { page } = app;
  await stats(app);
  const overview = await text(app.main());
  assert.match(overview, /3 Trainings 2 in 4 Wochen 1 Bestleistung zuletzt/);
  assert.match(await text(app.button(/^Kniebeuge /)), /^Kniebeuge 32,5 kg × 8 vor 7 Tagen ↗ \+54 % ›$/);
  assert.match(await text(app.button(/^Liegestütz /)), /^Liegestütz - × 12 vor 2 Wochen Neu ›$/);

  await openStats(app, 'Kniebeuge');
  await page.getByText('3 Trainings · zuletzt vor 7 Tagen').waitFor();
  const detail = await text(app.main());
  assert.match(detail, /41,2 kg 13\.03\.2026/);
  assert.match(detail, /Maximalkraft 41,2 kg 13\.03\.2026 Gewicht 32,5 kg 13\.03\.2026 Volumen 540 kg 06\.03\.2026/);
  assert.match(detail, /Seit Beginn: \+12,5 kg · \+54 % Maximalkraft in 5 Wochen/);
  assert.match(await page.getByRole('link', { name: 'Video suchen' }).getAttribute('href'), /youtube\.com.*Kniebeuge/);
  assert.match(await page.getByRole('link', { name: 'MuscleWiki' }).getAttribute('href'), /^https:\/\/musclewiki\.com/);

  const metrics = page.getByRole('group', { name: 'Kurve wählen' });
  await app.click('Gewicht', metrics);
  await page.getByRole('img', { name: /^Gewicht von 08\.02\.2026 bis 13\.03\.2026/ }).waitFor();
  assert.match(await text(app.main()), /32,5 kg 13\.03\.2026/);
  await app.click('Volumen', metrics);
  assert.match(await text(app.main()), /455 kg 13\.03\.2026/);
  const chart = page.getByRole('img', { name: /^Volumen von/ });
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await chart.click({ position: { x: box.width * 0.15, y: box.height / 2 } });
  await page.getByText('450 kg', { exact: true }).first().waitFor();
  assert.match(await text(app.main()), /450 kg 08\.02\.2026/);

  await app.click('Auswertung', app.main());
  await openStats(app, 'Liegestütz');
  const push = await text(app.main());
  assert.match(push, /Maximalkraft 72,8 kg 06\.03\.2026/);
  assert.match(push, /Volumen 1\.196 kg 06\.03\.2026/);
  assert.match(push, /06\.03\.2026 - × 12 - × 11 .*Körpergewicht 80 kg/);
});

appTest('muscle card: periods, figure, list and untrained muscles', async (app) => {
  const { page } = app;
  await stats(app);
  await app.click('Muskeln');
  // Four weeks, four weeks of history: Quadrizeps 4 sets / 4, Brust 2 / 4, secondary muscles half.
  const figure = page.getByRole('img', { name: /^Körperfigur/ });
  assert.equal(await figure.getAttribute('aria-label'), 'Körperfigur, Sätze pro Woche je Muskel, 4 Wochen: '
    + 'Quadrizeps 1, Brust 0,5, Gesäß 0,5, Vordere Schulter 0,3, Trizeps 0,3.');
  // The twelve days of training before that: 3 sets in 12/7 weeks.
  await page.getByRole('img', { name: 'Arbeitssätze pro Woche, 4 Wochen: Rücken 0, Brust 0,5, Rumpf 0, Schultern 0,3, Arme 0,3, Beine 1. '
    + 'Davor: Rücken 0, Brust 0, Rumpf 0, Schultern 0, Arme 0, Beine 1,8.' }).waitFor();

  const tap = async (x, y) => {
    const box = await figure.boundingBox();
    await figure.click({ position: { x: box.width * x, y: box.height * y } });
  };
  await tap(0.19, 0.53); // front of the left thigh
  await page.getByText('Quadrizeps: 1 Satz pro Woche, zuletzt vor 7 Tagen. Durch Kniebeuge.').waitFor();
  await tap(0.19, 0.53);
  await page.getByText('Quadrizeps: 1 Satz').waitFor({ state: 'detached' });
  await app.click('Latissimus');
  await page.getByText('Latissimus: in diesem Zeitraum nicht trainiert.').waitFor();

  await app.unfold('Im Detail');
  await app.click('Brust 0,5');
  await page.getByText('Brust: 0,5 Sätze pro Woche, zuletzt vor 2 Wochen. Durch Liegestütz.').waitFor();

  const periods = page.getByRole('group', { name: 'Zeitraum wählen' });
  await app.click('Gesamt', periods);
  // All 40 days: 7 sets of Kniebeuge and 2 of Liegestütz in 40/7 weeks.
  assert.match(await figure.getAttribute('aria-label'), /Gesamt: Quadrizeps 1,2, Gesäß 0,6, Brust 0,4, /);
  assert.equal(await page.getByRole('img', { name: /Davor:/ }).count(), 0);
  await app.click('3 Monate', periods);
  assert.equal(await app.button('3 Monate', periods).getAttribute('aria-pressed'), 'true');
  assert.match(await figure.getAttribute('aria-label'), /3 Monate: Quadrizeps 1,2, /);
});

appTest('the figure is coloured relative to the most trained muscle of the period', async (app) => {
  const { page } = app;
  await stats(app);
  await app.click('Muskeln');
  const figure = page.getByRole('img', { name: /^Körperfigur/ });
  // Fill of a muscle next to the accent colour, as the browser computes both.
  const colours = (muscle) => figure.locator(`[data-muscle="${muscle}"]`).first().evaluate(async (path) => {
    await Promise.all(path.getAnimations().map((a) => a.finished));
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--accent)';
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { fill: getComputedStyle(path).fill, accent };
  });
  // Four weeks: Quadrizeps 1 set per week is the most.
  const most = await colours('Quadrizeps');
  assert.equal(most.fill, most.accent);
  const half = await colours('Brust');
  assert.notEqual(half.fill, half.accent);
  await page.getByText('bis 1 Satz pro Woche').waitFor();
  await app.click('Gesamt', page.getByRole('group', { name: 'Zeitraum wählen' }));
  await page.getByText('bis 1,2 Sätze pro Woche').waitFor();
  assert.equal(await page.getByText('bis 1 Satz pro Woche').count(), 0);
});

appTest('a period without trainings has no legend for the figure', async (app) => {
  const { page } = app;
  await stats(app, sessions().slice(0, 1)); // 40 days ago
  await app.click('Muskeln');
  await page.getByText('In diesem Zeitraum hast du nicht trainiert.').waitFor();
  assert.equal(await page.getByText(/bis .* pro Woche/).count(), 0);
  await app.click('Gesamt', page.getByRole('group', { name: 'Zeitraum wählen' }));
  await page.getByText(/bis .* pro Woche/).waitFor();
});

appTest('an own muscle choice is kept and can go back to automatic', async (app) => {
  const { page } = app;
  await stats(app);
  await openStats(app, 'Kniebeuge');
  await page.getByText('Quadrizeps · mit: Gesäß', { exact: true }).waitFor();
  await app.click('Ändern');
  await app.click('Waden: aus');
  await app.click('Gesäß: mittrainiert');
  await page.getByText('Quadrizeps, Waden', { exact: true }).waitFor();
  await app.click('Waden: Hauptmuskel');
  await page.getByText('Quadrizeps · mit: Waden', { exact: true }).waitFor();
  assert.equal(await app.button('Automatisch').getAttribute('aria-pressed'), 'false');
  await app.reload();
  await app.tab('Auswertung');
  await openStats(app, 'Kniebeuge');
  await page.getByText('Quadrizeps · mit: Waden', { exact: true }).waitFor();
  await app.click('Auswertung', app.main());
  await app.click('Muskeln');
  assert.match(await page.getByRole('img', { name: /^Körperfigur/ }).getAttribute('aria-label'), /Waden 0,5/);
  await app.click('Übungen');
  await openStats(app, 'Kniebeuge');
  await app.click('Ändern');
  await app.click('Automatisch');
  await page.getByText('Quadrizeps · mit: Gesäß', { exact: true }).waitFor();
});

onBoth('a past training can be corrected, and the evaluation follows', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.tab('Verlauf');
  const list = await page.getByRole('listitem').allInnerTexts();
  assert.deepEqual(list.map((t) => t.replace(/\s+/g, ' ').trim()), [
    'März 2026 2 Trainings',
    'Fr., 13.03. · Ganzkörper (kurz) 45 min · 2 Sätze · Kniebeuge ›',
    'Fr., 06.03. · Ganzkörper (kurz) 45 min · 4 Sätze · Kniebeuge, Liegestütz ›',
    'Februar 2026 1 Training',
    'So., 08.02. · Ganzkörper (kurz) 45 min · 3 Sätze · Kniebeuge ›',
  ]);
  await page.getByRole('button', { name: 'Fr., 06.03.2026, Ganzkörper (kurz), 45 min · 4 Sätze, Kniebeuge, Liegestütz' }).waitFor();
  await app.button(/13\.03\.2026/).click();
  await page.getByRole('heading', { name: 'Zusammenfassung' }).waitFor();
  await app.button(/^Satz 1 bearbeiten: 32,5 kg × 8/).click();
  await app.field('Gewicht (kg)').fill('36');
  await app.click('Wiederholungen erhöhen');
  await app.click('RIR 0');
  await app.button(/^Satz 1 schließen: 36 kg × 9 @ 0 RIR/).waitFor();
  const bodyweight = app.field('Körpergewicht an diesem Tag (kg)');
  await bodyweight.fill('81,5');
  await app.reload();
  await app.tab('Verlauf');
  await app.button(/13\.03\.2026/).click();
  await app.button(/^Satz 1 bearbeiten: 36 kg × 9 @ 0 RIR/).waitFor();
  assert.equal(await bodyweight.inputValue(), '81,5');
  await app.tab('Auswertung');
  // 36 × (1 + 9/30) = 46.8
  await openStats(app, 'Kniebeuge');
  assert.match(await text(app.main()), /Maximalkraft 46,8 kg 13\.03\.2026/);
});

onBoth('a duration that is far too long can be corrected by hand', async (app) => {
  const { page } = app;
  const [old, last] = sessions().slice(1);
  // Finished hours late: 9 h and 20 s.
  const start = Date.parse(last.startedAt);
  last.endedAt = new Date(start + 540 * 60000 + 20000).toISOString();
  await app.seed({ sessions: [old, last] });
  const endedAt = () => page.evaluate(() => new Promise((done) => {
    indexedDB.open('workout-tracker').onsuccess = (open) => {
      const get = open.target.result.transaction('sessions').objectStore('sessions').get('s2');
      get.onsuccess = () => { open.target.result.close(); done(get.result.endedAt); };
    };
  }));
  const open = async () => {
    await app.tab('Verlauf');
    await app.button(/13\.03\.2026/).click();
  };
  const field = app.field('Dauer des Trainings (Minuten)');
  const meta = () => text(app.main().locator('p').first());
  const invalid = () => field.getAttribute('aria-invalid');
  await open();
  assert.equal(await field.inputValue(), '540');
  assert.match(await meta(), /540 min · 2 Sätze/);

  // Leaving it alone, or typing the same again, keeps the seconds.
  await field.focus();
  await field.blur();
  await field.fill('54');
  await field.fill('540');
  await field.blur();
  await app.settle();
  assert.equal(await endedAt(), last.endedAt);

  for (const bad of ['', '0', '1441', '6,5']) {
    await field.fill('54'); // on the way, as when deleting digit by digit
    await field.fill(bad);
    assert.equal(await invalid(), 'true', bad);
    assert.equal(await field.inputValue(), bad, 'what is typed stays');
    await app.settle();
    assert.equal(await endedAt(), last.endedAt, bad);
    await field.blur();
    assert.equal(await field.inputValue(), '540', bad);
    assert.equal(await invalid(), null);
  }

  await field.clear();
  await field.pressSequentially('62');
  assert.equal(await invalid(), 'false');
  assert.match(await meta(), /62 min · 2 Sätze/);
  await field.blur();
  await app.reload();
  await open();
  assert.equal(await field.inputValue(), '62');
  assert.equal(await endedAt(), new Date(start + 62 * 60000).toISOString());
  await app.click('Verlauf', app.main());
  await page.getByRole('button', { name: 'Fr., 13.03.2026, Ganzkörper (kurz), 62 min · 2 Sätze, Kniebeuge' }).waitFor();
  await app.tab('Einstellungen');
  const csv = await app.shareFile('CSV exportieren');
  assert.match(csv.text, /^s2;2026-03-13;[\d:]+;62;/m);
  const ai = await app.shareFile('Für KI teilen');
  assert.match(ai.text, /### 13\.03\.2026 · Ganzkörper \(kurz\) · 62 min/);
});

appTest('a training imported without an end says so and can be given a duration', async (app) => {
  const [last] = sessions().slice(2);
  await app.seed({ sessions: [{ ...last, endedAt: null }] });
  await app.tab('Verlauf');
  await app.button(/13\.03\.2026/).click();
  const field = app.field('Dauer des Trainings (Minuten)');
  assert.equal(await field.inputValue(), '');
  assert.equal(await field.getAttribute('placeholder'), 'nicht eingetragen');
  await field.fill('0');
  await field.blur();
  assert.equal(await field.inputValue(), '');
  await field.fill('50');
  await field.blur();
  assert.match(await text(app.main()), /50 min · 2 Sätze/);
});

appTest('sets and trainings can be deleted after asking', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.tab('Verlauf');
  await app.button(/13\.03\.2026/).click();
  const removeFirst = async () => {
    await app.button(/^Satz 1 bearbeiten/).click();
    await app.click('Satz löschen');
  };
  await removeFirst();
  const ask = page.getByRole('dialog', { name: 'Satz löschen?' });
  await ask.getByText('Kniebeuge, Satz 1').waitFor();
  assert.ok(await app.button('Löschen', ask).isDisabled());
  await app.answer('Abbrechen');
  await app.click('Satz löschen');
  await app.answer('Löschen');
  await app.button(/^Satz 1 bearbeiten: 32,5 kg × 6/).waitFor();
  assert.equal(await app.button(/^Satz 2/).count(), 0);
  await removeFirst(); // the last set takes the training with it
  await page.getByRole('dialog', { name: 'Training löschen?' }).waitFor();
  await app.answer('Löschen');
  await app.heading('Verlauf').waitFor();
  assert.equal(await app.trainings().count(), 2);
  await app.button(/06\.03\.2026/).click();
  await app.click('Training löschen');
  await app.answer('Löschen');
  await app.heading('Verlauf').waitFor();
  await app.reload();
  await app.tab('Verlauf');
  assert.equal(await app.trainings().count(), 1);
});

appTest('deleting all trainings needs two confirmations and keeps plan and running workout', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.start('Ganzkörper (kurz)');
  await app.check('Kniebeuge', 'Satz 1');
  await app.tab('Einstellungen');
  await app.click('Alle Trainings löschen');
  await page.getByText('3 Trainings werden gelöscht.').waitFor();
  await app.answer('Weiter');
  await page.getByRole('dialog', { name: 'Wirklich endgültig löschen?' }).waitFor();
  await app.answer('Abbrechen');
  await app.tab('Verlauf');
  assert.equal(await app.trainings().count(), 3);
  await app.tab('Einstellungen');
  await app.click('Alle Trainings löschen');
  await app.answer('Weiter');
  await app.answer('Endgültig löschen');
  await page.getByRole('status').filter({ hasText: 'Alle Trainings gelöscht' }).waitFor();
  await app.reload();
  await app.tab('Verlauf');
  await page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
  await app.tab('Auswertung');
  await page.getByText('Nach deinem ersten abgeschlossenen Training').waitFor();
  await app.tab('Training');
  await page.getByText('1/7 Sätze').waitFor();
});

appTest('one training gives best marks but no curve; the second one does', async (app) => {
  const { page } = app;
  await stats(app, sessions().slice(0, 2));
  await openStats(app, 'Liegestütz');
  await page.getByText('Ab dem zweiten Training entsteht hier eine Kurve.').waitFor();
  assert.equal(await page.getByRole('group', { name: 'Kurve wählen' }).count(), 0);
  assert.equal(await page.getByRole('img', { name: / von .* bis / }).count(), 0);
  assert.match(await text(app.main()), /Bestleistungen Maximalkraft 72,8 kg/);
  await app.click('Auswertung', app.main());
  await openStats(app, 'Kniebeuge');
  await page.getByRole('img', { name: /^Maximalkraft von / }).waitFor();
  assert.equal(await page.getByText('Ab dem zweiten Training').count(), 0);
});

appTest('a finished training says once how to change a set', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.tab('Verlauf');
  await app.button(/06\.03\.2026/).click();
  const tip = page.getByText('Tippe auf einen Satz, um ihn zu ändern.');
  assert.equal(await tip.count(), 1);
  assert.ok((await tip.boundingBox()).y < (await app.heading('Kniebeuge', 2).boundingBox()).y);
  const row = app.button(/^Satz 1 bearbeiten: /).first();
  assert.doesNotMatch(await row.innerText(), /Ändern/);
  await row.click();
  await app.button(/^Satz 1 schließen: /).getByText('Fertig').waitFor();
});
