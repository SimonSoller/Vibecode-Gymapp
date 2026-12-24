// Plan import, backup, restore, exports and rest timer setup.
import { aiReport, aiReportFilename } from '../aireport.js';
import {
  backupFilename, createBackup, csvFilename, planToJson, sessionsToCsv, validateBackup, validateHistory, validatePlan,
} from '../formats.js';
import { h, dialog, showError, toast } from './dom.js';
import { createOwnPlan, renderEditor } from './plan.js';
import { shareFile } from './share.js';
import { BUILD } from '../version.js';
import { createShortcut, isIos, SHORTCUT_NAME, startRest } from './timer.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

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
    return { value: JSON.parse(text.replace(/^\uFEFF/, '')) };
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
      text: `„${app.state.plan.name}“ wird durch „${result.plan.name}“ ersetzt, eigene Änderungen daran gehen verloren. `
        + 'Dein Verlauf bleibt erhalten.',
      ok: 'Ersetzen',
    });
    if (!yes) return;
  }
  app.state.ui.routineId = null; // the routine trained last is preselected again
  if (await app.savePlan(result.plan)) toast(`Plan „${result.plan.name}“ geladen`);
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
  if (result === 'cancelled') return;
  app.backedUp();
  if (result === 'downloaded') toast('Sicherung heruntergeladen');
}

/** Must be called directly from a tap. */
export const backUp = (app) => createBackupFile(app).catch((e) => showError('Sicherung fehlgeschlagen.', e));

const guide = () => dialog({
  title: 'Pausentimer einrichten',
  content: [
    h('ol', null,
      h('li', null, 'Tippe unten auf „Kurzbefehl anlegen“. Die App „Kurzbefehle“ öffnet einen leeren Kurzbefehl.'),
      h('li', null, 'Such die Aktion „Timer starten“ und füge sie hinzu.'),
      h('li', null, 'Tippe in der Aktion auf die Zahl und wähle „Kurzbefehleingabe“.'),
      h('li', null, 'Tippe auf „Minuten“ und wähle „Sekunden“.'),
      h('li', null, `Tippe oben auf den Namen, benenne den Kurzbefehl genau „${SHORTCUT_NAME}“ und tippe auf „Fertig“.`),
      h('li', null, 'Komm hierher zurück und tippe auf „Timer testen“. Fragt das iPhone um Erlaubnis, wähle „Erlauben“.')),
    h('h3', null, 'Klappt es nicht?'),
    h('ul', null,
      h('li', null, `„Kurzbefehl nicht gefunden“: Der Name stimmt nicht genau, er muss „${SHORTCUT_NAME}“ lauten.`),
      h('li', null, 'Der Timer läuft viel zu lang: Die Einheit steht noch auf „Minuten“.'),
      h('li', null, 'Kein Ton: In der App „Uhr“ unter „Timer“ einen Ton wählen und die Lautstärke prüfen.'),
      h('li', null, 'Zurück zur App: Tippe oben links auf den Namen der App.')),
  ],
  actions: [
    { label: 'Kurzbefehl anlegen', primary: true, onclick: createShortcut },
    { label: 'Timer testen', onclick: () => startRest(10) },
  ],
  ok: null,
  cancel: 'Schließen',
});

// Like the backup, shared without awaiting anything first. It does not count as one.
async function shareForAi(app) {
  const { plan, sessions, muscles } = app.state;
  const now = new Date();
  const result = await shareFile(aiReportFilename(now), aiReport({ plan, sessions, muscles }, now), 'text/plain');
  if (result === 'downloaded') toast('Datei heruntergeladen');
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
    if (await app.replaceAll(result.data)) toast('Sicherung wiederhergestellt');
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

/** Must be called directly from a tap. */
export async function sharePlan(app) {
  const result = await shareFile('plan.json', planToJson(app.state.plan), 'application/json');
  if (result === 'downloaded') toast('Plan heruntergeladen');
}

export function renderData(app) {
  const { plan, sessions, active, ui } = app.state;
  if (ui.editor) return renderEditor(app, () => sharePlan(app).catch((e) => showError('Teilen fehlgeschlagen.', e)));
  const button = (label, onclick, props) => h('button', { type: 'button', class: 'btn wide', onclick, ...props }, label);
  return [
    h('h1', { 'data-key': 'title' }, 'Daten'),
    h('section', { class: 'card', 'data-key': 'plan' },
      h('h2', null, 'Trainingsplan'),
      h('p', { class: 'muted' }, plan ? plan.name : 'Kein Plan geladen.'),
      active && h('p', { class: 'muted' }, 'Während eines Trainings kann der Plan nicht geändert werden.'),
      plan
        ? button('Plan bearbeiten', () => app.nav.open({ editor: true }), { disabled: !!active })
        : button('Eigenen Plan erstellen', () => createOwnPlan(app), { disabled: !!active }),
      button('Plan importieren', () => importPlan(app), { disabled: !!active }),
      button('Demo-Plan laden', () => loadDemoPlan(app), { disabled: !!active })),
    h('section', { class: 'card', 'data-key': 'backup' },
      h('h2', null, 'Sicherung'),
      h('p', { class: 'muted' }, app.state.lastBackup
        ? `Letzte Sicherung: ${dateFormat.format(new Date(app.state.lastBackup))}`
        : 'Noch keine Sicherung'),
      button('Sicherung erstellen', () => backUp(app)),
      button('Sicherung wiederherstellen', () => restoreBackup(app)),
      button('CSV exportieren', () => exportCsv(app).catch((e) => showError('CSV-Export fehlgeschlagen.', e)),
        { disabled: sessions.length === 0 })),
    h('section', { class: 'card', 'data-key': 'ai' },
      h('h2', null, 'KI-Auswertung'),
      h('p', { class: 'muted' }, 'Schickt deinen Plan und deine Trainings der letzten 3 Monate mit einer fertigen Frage an eine KI deiner Wahl, zum Beispiel Claude.'),
      button('Für KI teilen', () => shareForAi(app).catch((e) => showError('Teilen fehlgeschlagen.', e)),
        { disabled: sessions.length === 0 }),
      h('small', null, 'Enthält auch Körpergewicht und Notizen. Verschickt wird erst, wenn du eine App auswählst.')),
    h('section', { class: 'card', 'data-key': 'history' },
      h('h2', null, 'Trainings hinzufügen'),
      h('p', { class: 'muted' }, 'Übernimmt fehlende Trainings aus der Sicherung eines anderen Geräts. Plan und vorhandene Trainings bleiben unverändert.'),
      button('Trainings importieren', () => importSessions(app))),
    h('section', { class: 'card', 'data-key': 'timer' },
      h('h2', null, 'Pausentimer'),
      h('p', { class: 'muted' }, isIos
        ? 'Nach jedem Arbeitssatz startet der Timer des iPhones. Dafür brauchst du einmalig einen Kurzbefehl.'
        : 'Nach jedem Arbeitssatz läuft die Pause unten in der App, am Ende vibriert das Gerät. Lass die App dabei offen: Im Hintergrund oder bei gesperrtem Bildschirm vibriert es nicht.'),
      button('Timer testen (10 s)', () => startRest(10)),
      isIos && button('Anleitung zum Einrichten', guide)),
    h('section', { class: 'card', 'data-key': 'delete' },
      h('h2', null, 'Löschen'),
      button('Alle Trainings löschen', () => deleteAllSessions(app), { class: 'btn danger-quiet wide', disabled: sessions.length === 0 })),
    h('p', { class: 'muted', 'data-key': 'note' },
      'Alle Daten liegen nur auf diesem Gerät. Wird die App vom Home-Bildschirm gelöscht oder geht das Gerät verloren, sind sie weg. Nur eine Sicherungsdatei schützt davor.'),
    h('p', { class: 'muted version', 'data-key': 'version' }, `Version ${BUILD}`),
  ];
}
