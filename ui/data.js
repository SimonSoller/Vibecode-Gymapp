// The „Einstellungen“ tab (key `data`): look, plan, backup and restore, exports, rest timer and deleting.
import { aiReport, aiReportFilename } from '../aireport.js';
import { csvFilename, sessionsToCsv, validateBackup, validateHistory } from '../formats.js';
import { backUp, createOwnPlan, importPlan, loadDemoPlan, parseJson, pickFile, reportErrors } from './actions.js';
import { h, svg, dialog, showError, toast } from './dom.js';
import { formatDate } from './parts.js';
import { shareFile } from './share.js';
import { BUILD } from '../version.js';
import { createShortcut, isIos, SHORTCUT_NAME, startRest } from './timer.js';

/** @typedef {import('../types.js').App} App */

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

// Colour of the square and glyph of each row's icon.
const ICONS = {
  plan: ['blue', 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'],
  create: ['blue', 'M12 5v14M5 12h14'],
  importPlan: ['blue', 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14'],
  demo: ['blue', 'M8 5l11 7-11 7z'],
  backUp: ['green', 'M12 15V4M7.5 8.5L12 4l4.5 4.5M5 20h14'],
  restore: ['green', 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5'],
  add: ['green', 'M12 5v14M5 12h14'],
  ai: ['indigo', 'M12 3l2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z'],
  table: ['gray', 'M4 5h16v14H4zM4 10h16M10 5v14'],
  timer: ['orange', 'M12 9.5v4l2.5 2M12 21a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM9.5 2.5h5'],
  guide: ['orange', 'M9 8.5a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.3-1.6 2.5M12 18.5h.01'],
};

/**
 * A row of a group. `value` stands at the right and describes the row; `leads`: the tap opens something.
 */
function row(label, onclick, { icon, value, leads = false, danger = false, disabled = false } = {}) {
  const [color, path] = icon ? ICONS[icon] : [];
  return h('button', {
    type: 'button',
    class: `${icon ? 'with-icon' : ''}${danger ? ' danger' : ''}`,
    onclick,
    disabled,
    'aria-labelledby': value && `${icon}-label`,
    'aria-describedby': value && `${icon}-value`,
  },
  icon && h('span', { class: 'row-icon', vars: { '--icon': `var(--icon-${color})` }, 'aria-hidden': 'true' },
    svg('svg', { viewBox: '0 0 24 24' }, svg('path', { d: path }))),
  h('span', { class: 'row-label', id: value && `${icon}-label` }, label),
  value && h('span', { class: 'row-value', id: `${icon}-value` }, value),
  leads && h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'));
}

/** A titled card of rows with its explanations below. */
const group = (key, title, rows, ...notes) => h('section', { class: 'group', 'data-key': key },
  h('h2', { class: 'group-title' }, title),
  h('div', { class: 'rows' }, rows),
  notes.some(Boolean) && h('div', { class: 'group-note muted' }, notes.map((note) => note && h('p', null, note))));

// Real radios, so that the arrow keys work. theme.js applies the choice; nothing needs to be drawn again.
const choices = (kind, label, attrs, face) => h('div', { ...attrs, role: 'radiogroup', 'aria-label': label },
  window.appearance.options(kind).map(([value, name]) => h('label', null,
    h('input', {
      type: 'radio', name: kind, value, checked: window.appearance.get(kind) === value,
      onchange: () => window.appearance.set(kind, value),
    }),
    face(value, name))));

/** @param {App} app */
export function renderData(app) {
  const { plan, sessions, active, lastBackup } = app.state;
  const locked = !!active;
  const empty = sessions.length === 0;
  return [
    h('h1', { 'data-key': 'title' }, 'Einstellungen'),
    group('look', 'Darstellung', [
      h('div', null, choices('look', 'Erscheinungsbild', { class: 'segmented' }, (_, name) => h('span', null, name))),
      h('div', null, choices('color', 'Farbe', { class: 'swatches' }, (value, name) =>
        h('span', { vars: { '--swatch': `var(--${value})` } }, h('b', { class: 'sr-only' }, name)))),
    ]),
    group('plan', 'Trainingsplan', [
      plan
        ? row('Plan bearbeiten', () => app.nav.open({ editor: true }), { icon: 'plan', value: plan.name, leads: true, disabled: locked })
        : row('Eigenen Plan erstellen', () => createOwnPlan(app), { icon: 'create', leads: true, disabled: locked }),
      row('Plan importieren', () => importPlan(app), { icon: 'importPlan', leads: true, disabled: locked }),
      !plan && row('Demo-Plan laden', () => loadDemoPlan(app), { icon: 'demo', disabled: locked }),
    ], !plan && 'Kein Plan geladen.', locked && 'Während eines Trainings kann der Plan nicht geändert werden.'),
    group('backup', 'Sicherung', [
      row('Sicherung erstellen', () => backUp(app), { icon: 'backUp', leads: true }),
      row('Sicherung wiederherstellen', () => restoreBackup(app), { icon: 'restore', leads: true }),
      row('Trainings importieren', () => importSessions(app), { icon: 'add', leads: true }),
    ], lastBackup ? `Letzte Sicherung: ${formatDate(lastBackup)}` : 'Noch keine Sicherung',
    '„Trainings importieren“ übernimmt fehlende Trainings aus der Sicherung eines anderen Geräts. Plan und vorhandene Trainings bleiben unverändert.'),
    group('share', 'Weitergeben', [
      row('Für KI teilen', () => shareForAi(app).catch((e) => showError('Teilen fehlgeschlagen.', e)),
        { icon: 'ai', leads: true, disabled: empty }),
      row('CSV exportieren', () => exportCsv(app).catch((e) => showError('CSV-Export fehlgeschlagen.', e)),
        { icon: 'table', leads: true, disabled: empty }),
    ], '„Für KI teilen“ schickt deinen Plan und deine Trainings der letzten 3 Monate mit einer fertigen Frage an eine KI deiner Wahl, zum Beispiel Claude.',
    'Die Datei enthält auch Körpergewicht und Notizen. Verschickt wird erst, wenn du eine App auswählst.'),
    group('timer', 'Pausentimer', [
      row('Timer testen (10 s)', () => startRest(10), { icon: 'timer' }),
      isIos && row('Anleitung zum Einrichten', guide, { icon: 'guide', leads: true }),
    ], isIos
      ? 'Nach jedem Arbeitssatz startet der Timer des iPhones. Dafür brauchst du einmalig einen Kurzbefehl.'
      : 'Nach jedem Arbeitssatz läuft die Pause unten in der App, am Ende vibriert das Gerät. Lass die App dabei offen: Im Hintergrund oder bei gesperrtem Bildschirm vibriert es nicht.'),
    group('delete', 'Löschen', [
      row('Alle Trainings löschen', () => deleteAllSessions(app), { danger: true, disabled: empty }),
    ]),
    h('p', { class: 'muted group-note', 'data-key': 'note' },
      'Alle Daten liegen nur auf diesem Gerät. Wird die App vom Home-Bildschirm gelöscht oder geht das Gerät verloren, sind sie weg. Nur eine Sicherungsdatei schützt davor.'),
    h('p', { class: 'muted version', 'data-key': 'version' }, `Version ${BUILD}`),
  ];
}
