// Plan import, backup, restore, CSV export and rest timer setup.
import {
  backupFilename, createBackup, csvFilename, sessionsToCsv, validateBackup, validateHistory, validatePlan,
} from '../formats.js';
import { h, dialog, showError, toast } from './dom.js';
import { shareFile } from './share.js';
import { BUILD } from '../version.js';
import { isIos, SHORTCUT_NAME, startRest } from './timer.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

// Must be called directly from a tap, otherwise iOS does not open the file picker.
function pickFile(accept, onText) {
  document.getElementById('file-input')?.remove();
  const input = h('input', { type: 'file', id: 'file-input', class: 'sr-only', accept, tabindex: '-1', 'aria-hidden': 'true' });
  input.onchange = async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('Datei ist zu groß');
      await onText(await file.text());
    } catch (error) {
      showError('Die Datei konnte nicht verarbeitet werden.', error);
    }
  };
  document.body.append(input);
  input.click();
}

function parseJson(text) {
  try {
    return { value: JSON.parse(text.replace(/^﻿/, '')) };
  } catch {
    return null;
  }
}

const reportErrors = (title, errors) => dialog({
  title,
  items: errors.length > 20 ? [...errors.slice(0, 20), `und ${errors.length - 20} weitere`] : errors,
  cancel: null,
});

async function applyPlan(app, raw) {
  const result = validatePlan(raw);
  if (!result.ok) {
    await reportErrors('Plan nicht importiert', result.errors);
    return;
  }
  if (app.state.active) {
    showError('Während eines Trainings kann kein Plan importiert werden.');
    return;
  }
  if (app.state.plan) {
    const yes = await dialog({
      title: 'Plan ersetzen?',
      text: `„${app.state.plan.name}“ wird durch „${result.plan.name}“ ersetzt. Dein Verlauf bleibt erhalten.`,
      ok: 'Ersetzen',
    });
    if (!yes) return;
  }
  await app.savePlan(result.plan);
  toast(`Plan „${result.plan.name}“ geladen`);
}

export function importPlan(app) {
  pickFile('.json,application/json', async (text) => {
    const json = parseJson(text);
    if (!json) await reportErrors('Plan nicht importiert', ['Die Datei ist kein gültiges JSON.']);
    else await applyPlan(app, json.value);
  });
}

export async function loadDemoPlan(app) {
  try {
    const response = await fetch('demo-plan.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await applyPlan(app, await response.json());
  } catch (error) {
    showError('Der Demo-Plan konnte nicht geladen werden.', error);
  }
}

// Built from memory without awaiting anything, so the share sheet still counts as user initiated.
async function createBackupFile(app) {
  const { plan, sessions, active, muscles } = app.state;
  const backup = createBackup({ plan, sessions, active, muscles }, new Date().toISOString());
  const result = await shareFile(backupFilename(new Date()), JSON.stringify(backup, null, 2), 'application/json');
  if (result === 'downloaded') toast('Sicherung heruntergeladen');
}

async function exportCsv(app) {
  const result = await shareFile(csvFilename(new Date()), sessionsToCsv(app.state.sessions), 'text/csv');
  if (result === 'downloaded') toast('CSV heruntergeladen');
}

function restoreBackup(app) {
  pickFile('.json,application/json', async (text) => {
    const json = parseJson(text);
    const result = json ? validateBackup(json.value) : { ok: false, errors: ['Die Datei ist kein gültiges JSON.'] };
    if (!result.ok) {
      await reportErrors('Sicherung nicht wiederhergestellt', result.errors);
      return;
    }
    const count = result.data.sessions.length;
    const yes = await dialog({
      title: 'Sicherung wiederherstellen?',
      text: `Die Sicherung enthält ${count === 1 ? 'ein Training' : `${count} Trainings`}. Plan, Verlauf und ein laufendes Training auf diesem Gerät werden vollständig überschrieben.`,
      ok: 'Überschreiben',
      danger: true,
    });
    if (!yes) return;
    await app.replaceAll(result.data);
    toast('Sicherung wiederhergestellt');
  });
}

function importSessions(app) {
  pickFile('.json,application/json', async (text) => {
    const json = parseJson(text);
    const result = json ? validateHistory(json.value) : { ok: false, errors: ['Die Datei ist kein gültiges JSON.'] };
    if (!result.ok) {
      await reportErrors('Trainings nicht importiert', result.errors);
      return;
    }
    const added = await app.addSessions(result.sessions);
    if (added === null) return;
    if (added === 0) toast('Alle Trainings sind schon vorhanden');
    else toast(added === 1 ? '1 Training hinzugefügt' : `${added} Trainings hinzugefügt`);
  });
}

async function deleteAllSessions(app) {
  const count = app.state.sessions.length;
  const first = await dialog({
    title: 'Alle Trainings löschen?',
    text: `${count === 1 ? '1 Training wird' : `${count} Trainings werden`} gelöscht. Dein Plan und ein laufendes Training bleiben erhalten. Erstelle vorher am besten eine Sicherung.`,
    ok: 'Weiter',
    danger: true,
  });
  if (!first) return;
  const second = await dialog({
    title: 'Wirklich endgültig löschen?',
    text: 'Das lässt sich nicht rückgängig machen.',
    ok: 'Endgültig löschen',
    danger: true,
  });
  if (second && await app.deleteAllSessions()) toast('Alle Trainings gelöscht');
}

export function renderData(app) {
  const { plan, sessions, active } = app.state;
  const button = (label, onclick, props) => h('button', { type: 'button', class: 'btn wide', onclick, ...props }, label);
  return [
    h('h1', { 'data-key': 'title' }, 'Daten'),
    h('section', { class: 'card', 'data-key': 'plan' },
      h('h2', null, 'Trainingsplan'),
      h('p', { class: 'muted' }, plan ? plan.name : 'Kein Plan geladen.'),
      active && h('p', { class: 'muted' }, 'Während eines Trainings kann der Plan nicht geändert werden.'),
      button('Plan importieren', () => importPlan(app), { disabled: !!active }),
      button('Demo-Plan laden', () => loadDemoPlan(app), { disabled: !!active })),
    h('section', { class: 'card', 'data-key': 'backup' },
      h('h2', null, 'Sicherung'),
      button('Sicherung erstellen', () => createBackupFile(app).catch((e) => showError('Sicherung fehlgeschlagen.', e))),
      button('Sicherung wiederherstellen', () => restoreBackup(app)),
      button('CSV exportieren', () => exportCsv(app).catch((e) => showError('CSV-Export fehlgeschlagen.', e)),
        { disabled: sessions.length === 0 })),
    h('section', { class: 'card', 'data-key': 'history' },
      h('h2', null, 'Trainings hinzufügen'),
      h('p', { class: 'muted' }, 'Übernimmt fehlende Trainings aus der Sicherung eines anderen Geräts. Plan und vorhandene Trainings bleiben unverändert.'),
      button('Trainings importieren', () => importSessions(app))),
    h('section', { class: 'card', 'data-key': 'timer' },
      h('h2', null, 'Pausentimer'),
      isIos ? [
        h('p', { class: 'muted' }, 'Nach jedem Arbeitssatz startet der Timer des iPhones. Dafür brauchst du einmalig einen Kurzbefehl:'),
        h('ol', null,
          h('li', null, `In der App „Kurzbefehle“ einen neuen Kurzbefehl „${SHORTCUT_NAME}“ anlegen.`),
          h('li', null, 'Die Aktion „Timer starten“ hinzufügen.'),
          h('li', null, 'Als Dauer „Kurzbefehleingabe“ und als Einheit „Sekunden“ wählen.'),
          h('li', null, 'Hier testen.')),
      ] : h('p', { class: 'muted' }, 'Nach jedem Arbeitssatz läuft die Pause unten in der App, am Ende vibriert das Gerät. Lass die App dabei offen: Im Hintergrund oder bei gesperrtem Bildschirm vibriert es nicht.'),
      button('Timer testen (10 s)', () => startRest(10))),
    h('section', { class: 'card', 'data-key': 'delete' },
      h('h2', null, 'Löschen'),
      button('Alle Trainings löschen', () => deleteAllSessions(app), { class: 'btn danger-quiet wide', disabled: sessions.length === 0 })),
    h('p', { class: 'muted', 'data-key': 'note' },
      'Alle Daten liegen nur auf diesem Gerät. Wird die App vom Home-Bildschirm gelöscht oder geht das Gerät verloren, sind sie weg. Nur eine Sicherungsdatei schützt davor.'),
    h('p', { class: 'muted version', 'data-key': 'version' }, `Version ${BUILD}`),
  ];
}
