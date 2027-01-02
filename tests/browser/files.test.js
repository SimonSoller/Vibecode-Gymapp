// Files in and out: backup and restore, importing trainings, older files, CSV, the AI text and the plan.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  appTest, backupFile, closeProfile, daysAgo, demoPlan, historyFile, IPHONE, onBoth, openProfile, training,
} from './helpers.js';

const sessions = () => [
  training({ id: 'b1', date: daysAgo(14), bodyweight: 80, done: { 'demo-kniebeuge': [[30, 10, 1], [30, 8, 0]] }, notes: { 'demo-kniebeuge': 'tief; "sauber"' } }),
  training({ id: 'b2', date: daysAgo(7), done: { 'demo-rudern': [[12.5, 12]] } }),
  training({ id: 'b3', date: daysAgo(2), done: { 'demo-plank': [[0, 45]] } }),
];

const withoutTime = (file) => {
  const { createdAt, ...rest } = JSON.parse(file.text);
  assert.ok(createdAt);
  return rest;
};
const toast = (app, text) => app.page.getByRole('status').filter({ hasText: text }).waitFor();

/** Restores a backup file and confirms. */
async function restore(app, content) {
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'backup.json', content);
  await app.answer('Überschreiben');
  await toast(app, 'Sicherung wiederhergestellt');
}

onBoth('a backup restored in a fresh profile gives identical data, with a running workout', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await app.click('Ändern');
  await app.click('Waden: aus');
  await app.tab('Training');
  await app.start('Ganzkörper (kurz)');
  await app.check('Kniebeuge', 'Satz 1');
  await (await app.note('Kabelrudern')).fill('Griff eng');
  const rows = await app.sets('Kniebeuge');
  await app.tab('Einstellungen');
  const first = await app.shareFile('Sicherung erstellen');
  assert.equal(first.name, 'workout-backup-2026-03-20.json');
  await page.getByText('Letzte Sicherung: 20.03.2026').waitFor();
  const data = withoutTime(first);
  assert.equal(data.sessions.length, 3);
  assert.ok(data.active);

  const fresh = await openProfile({ device: app.device });
  await fresh.load();
  await fresh.tab('Einstellungen');
  await fresh.chooseFile('Sicherung wiederherstellen', 'backup.json', first.text);
  const ask = fresh.page.getByRole('dialog', { name: 'Sicherung wiederherstellen?' });
  await ask.getByText('Die Sicherung enthält 3 Trainings.').waitFor();
  assert.ok(await fresh.button('Überschreiben', ask).isDisabled());
  await fresh.answer('Überschreiben');
  await toast(fresh, 'Sicherung wiederhergestellt');
  await fresh.reload();
  await fresh.heading('Ganzkörper (kurz)').waitFor();
  assert.deepEqual(await fresh.sets('Kniebeuge'), rows);
  await fresh.show('Kabelrudern');
  assert.equal(await fresh.field('Notiz', fresh.exercise('Kabelrudern')).inputValue(), 'Griff eng');
  await fresh.tab('Einstellungen');
  assert.deepEqual(withoutTime(await fresh.shareFile('Sicherung erstellen')), data);
  await closeProfile(fresh);
});

appTest('restoring overwrites; a wrong file and Abbrechen change nothing', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'plan.json', demoPlan());
  await page.getByRole('dialog', { name: 'Sicherung nicht wiederhergestellt' }).getByText('Sicherung: Das ist keine Sicherungsdatei dieser App.').waitFor();
  await app.answer('OK');
  // An own muscle choice; a backup without one must leave it alone.
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await app.click('Ändern');
  await app.click('Waden: aus');
  await app.tab('Einstellungen');
  await restore(app, backupFile({ sessions: sessions() }));
  await app.tab('Auswertung');
  await app.button(/^Kniebeuge /).click();
  await page.getByText('Quadrizeps, Waden · mit: Gesäß', { exact: true }).waitFor();
  await app.tab('Einstellungen');
  await app.chooseFile('Sicherung wiederherstellen', 'empty.json', backupFile());
  await app.answer('Abbrechen');
  await app.tab('Verlauf');
  assert.equal(await app.trainings().count(), 3);
  await restore(app, backupFile());
  await app.tab('Verlauf');
  await page.getByText('Noch keine abgeschlossenen Trainings.').waitFor();
});

appTest('importing trainings twice adds nothing and leaves the plan alone', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions().slice(0, 1) });
  await app.tab('Einstellungen');
  await app.chooseFile('Trainings importieren', 't.json', historyFile(sessions()));
  await toast(app, '2 Trainings hinzugefügt');
  await app.chooseFile('Trainings importieren', 't.json', historyFile(sessions()));
  await toast(app, 'Alle Trainings sind schon vorhanden');
  // A backup of another device works too; its plan is ignored.
  const other = { ...demoPlan(), name: 'Anderer Plan' };
  const extra = training({ id: 'b4', date: daysAgo(1), done: { 'demo-curl': [[5, 12]] } });
  await app.chooseFile('Trainings importieren', 't.json', backupFile({ plan: other, sessions: [extra] }));
  await toast(app, '1 Training hinzugefügt');
  await page.getByText('Demo-Plan', { exact: true }).waitFor();
  await app.chooseFile('Trainings importieren', 't.json', demoPlan());
  await page.getByRole('dialog', { name: 'Trainings nicht importiert' }).getByText('Trainings: Das ist keine Datei mit Trainings dieser App.').waitFor();
  await app.answer('OK');
  await app.reload();
  await app.tab('Verlauf');
  assert.equal(await app.trainings().count(), 4);
});

appTest('an older backup and a plan with warm-up lists still import', async (app) => {
  const old = {
    schemaVersion: 1,
    name: 'Alter Plan',
    exercises: [{
      id: 'probe-druck', name: 'Probedrücken', range: [8, 12], restSeconds: 90, startWeight: 20, weightStep: 2.5,
      warmup: [{ percent: 50, reps: 8 }, { percent: 75, reps: 3 }], sets: [{}, {}, {}],
    }],
    routines: [{ id: 'a', name: 'Alt A', blocks: [{ slots: [{ exerciseId: 'probe-druck' }] }] }],
  };
  const expectRows = async () => {
    await app.tab('Training');
    await app.start();
    assert.deepEqual((await app.sets('Probedrücken')).map((s) => s.split(', Ziel')[0]), [
      'Aufwärmsatz: 10 kg × 5', 'Aufwärmsatz: 15 kg × 3', 'Satz 1: 20 kg × 8', 'Satz 2: 20 kg × 8', 'Satz 3: 20 kg × 8',
    ]);
    await app.click('Training verwerfen');
    await app.answer('Verwerfen');
  };
  await app.tab('Einstellungen');
  await app.chooseFile('Plan importieren', 'plan.json', old);
  await toast(app, 'geladen');
  await expectRows();

  // The older backup knows no muscle choice and no running workout.
  const backup = backupFile({ plan: { ...old, name: 'Gesicherter Plan' }, sessions: sessions() });
  delete backup.active;
  await restore(app, backup);
  await app.page.getByText('Gesicherter Plan', { exact: true }).waitFor();
  await expectRows();
  await app.tab('Verlauf');
  assert.equal(await app.trainings().count(), 3);
});

appTest('CSV has one line per done set, German style', async (app) => {
  await app.seed({ sessions: sessions() });
  await app.tab('Einstellungen');
  const file = await app.shareFile('CSV exportieren');
  assert.equal(file.name, 'workout-log-2026-03-20.csv');
  assert.equal(file.type, 'text/csv');
  // File#text() drops the byte order mark; the download below shows the bytes.
  assert.deepEqual(file.text.split('\r\n'), [
    'session_id;date;start;duration_min;routine;bodyweight_kg;block;exercise_id;exercise;load_type;set_no;set_type;weight_kg;reps;seconds;rir;note;minutes;speed_level',
    'b1;2026-03-06;10:00;45;Ganzkörper (kurz);80,0;1;demo-kniebeuge;Kniebeuge;external;1;work;30,0;10;;1;"tief; ""sauber""";;',
    'b1;2026-03-06;10:00;45;Ganzkörper (kurz);80,0;1;demo-kniebeuge;Kniebeuge;external;2;work;30,0;8;;0;"tief; ""sauber""";;',
    'b2;2026-03-13;10:00;45;Ganzkörper (kurz);;1;demo-rudern;Kabelrudern;external;1;work;12,5;12;;;;;',
    'b3;2026-03-18;10:00;45;Ganzkörper (kurz);;1;demo-plank;Unterarmstütz;bodyweight;1;work;0,0;;45;;;;',
    '',
  ]);
  await app.page.evaluate(() => { window.__shareMode = 'download'; });
  const download = app.page.waitForEvent('download');
  await app.click('CSV exportieren');
  const saved = await readFile(await (await download).path());
  assert.deepEqual([...saved.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  await toast(app, 'CSV heruntergeladen');
});

appTest('sharing for an AI gives a text with the trainings and an importable plan', { device: IPHONE }, async (app) => {
  await app.seed({ sessions: sessions() });
  await app.tab('Einstellungen');
  const file = await app.shareFile('Für KI teilen');
  assert.equal(file.name, 'training-fuer-ki-2026-03-20.txt');
  assert.match(file.type, /^text\/plain/);
  for (const part of ['Stand: 20.03.2026', '06.03.2026', 'Körpergewicht 80 kg', 'Kniebeuge: 30 kg × 10 @1, 30 kg × 8 @0', 'Notiz: tief; "sauber"']) {
    assert.ok(file.text.includes(part), part);
  }
  const plan = JSON.parse(file.text.match(/```json\n([\s\S]*?)\n```/)[1]);
  assert.equal(plan.exercises.length, demoPlan().exercises.length);
  await app.page.getByText('Noch keine Sicherung').waitFor(); // it is no backup
});

appTest('the backup reminder, a cancelled share and a download', async (app) => {
  const { page } = app;
  await app.seed({ sessions: sessions() });
  const reminder = page.getByRole('heading', { name: '3 Trainings, noch keine Sicherung' });
  await reminder.waitFor();
  await page.evaluate(() => { window.__shareMode = 'cancel'; });
  await app.click('Jetzt sichern');
  await app.tab('Einstellungen');
  await page.getByText('Noch keine Sicherung').waitFor();
  await app.tab('Training');
  await reminder.waitFor();
  await app.click('Später');
  await reminder.waitFor({ state: 'detached' });
  await app.reload();
  assert.equal(await reminder.count(), 0);
  await page.evaluate(() => { window.__shareMode = 'download'; });
  await app.tab('Einstellungen');
  const download = page.waitForEvent('download');
  await app.click('Sicherung erstellen');
  assert.equal((await download).suggestedFilename(), 'workout-backup-2026-03-20.json');
  await toast(app, 'Sicherung heruntergeladen');
  await page.getByText('Letzte Sicherung: 20.03.2026').waitFor();
});

appTest('the plan as a file imports again unchanged', async (app) => {
  await app.seed();
  const share = async (profile) => {
    await profile.tab('Einstellungen');
    await profile.click('Plan bearbeiten');
    return profile.shareFile('Plan als Datei teilen');
  };
  const file = await share(app);
  assert.equal(file.name, 'plan.json');
  const fresh = await openProfile();
  await fresh.load();
  await fresh.seed({ plan: file.text });
  assert.equal((await share(fresh)).text, file.text);
  await closeProfile(fresh);
});
