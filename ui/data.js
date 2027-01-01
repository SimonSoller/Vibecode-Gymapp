// The „Einstellungen“ tab (key `data`): look, plan, backup and restore, exports, AI summary, rest timer and deleting.
import { aiReport, aiReportFilename } from '../aireport.js';
import { csvFilename, sessionsToCsv, validateBackup, validateHistory } from '../formats.js';
import { isKey } from '../gemini.js';
import { clearTest, testKey, testState } from './ai.js';
import { backUp, createOwnPlan, importPlan, loadDemoPlan, parseJson, pickFile, reportErrors } from './actions.js';
import { h, svg, dialog, showError, toast } from './dom.js';
import { chevron, foldRow, formatDate, group, summaryPoints, switchRow } from './parts.js';
import { viewBottom } from './motion.js';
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

const keyGuide = () => dialog({
  title: 'Schlüssel von Google',
  content: [
    h('ol', null,
      h('li', null, 'Tippe unten auf „Google AI Studio öffnen“ und melde dich mit einem Google-Konto an.'),
      h('li', null, 'Stimm den Bedingungen zu.'),
      h('li', null, 'Tippe auf „Get API key“ und dann auf „Create API key“. Fragt Google nach einem Projekt, leg ein neues an.'),
      h('li', null, 'Aktiviere keine Abrechnung („Billing“), dann bleibt es kostenlos.'),
      h('li', null, 'Kopiere den Schlüssel, füg ihn hier ein und tippe auf „Mit letztem Training testen“.')),
    h('p', null, 'Behandle den Schlüssel wie ein Passwort und gib ihn nicht weiter.'),
  ],
  actions: [{ label: 'Google AI Studio öffnen', primary: true, href: 'https://aistudio.google.com/apikey' }],
  ok: null,
  cancel: 'Schließen',
});

// The key as typed, while it differs from the stored one by spaces or cannot be one.
let typed = null;
const badKey = () => typed !== null && typed.trim() !== '' && !isKey(typed.trim());

// The part of the AI group about a key that works is folded away. Opened by hand it stays so, until the next start.
let unfolded = false;
let justTested = null; // the timer while the folded row says that the test has just passed
let wasTested = null; // at the last draw

function passed(app) {
  unfolded = false;
  clearTimeout(justTested);
  justTested = setTimeout(() => {
    justTested = null;
    if (app.state.tab === 'data') app.render();
  }, 6000);
  // The tapped button folds away: after the draw the focus goes to the row that brings it back.
  queueMicrotask(() => {
    const at = document.activeElement;
    if (!at || at === document.body) document.querySelector('#main .fold-row')?.focus({ preventScroll: true });
  });
}

// Whether the open part is on screen, or scrolled past.
function looking() {
  const part = document.querySelector('#main .key-row');
  return !!part && part.closest('section').getBoundingClientRect().top < viewBottom(document.getElementById('main'));
}

function keyRow(app) {
  const { key } = app.state.ai;
  const bad = badKey();
  // Not a password field: iOS would offer to save it. style.css shows it as dots.
  return h('label', { class: 'field-row key-row with-icon' },
    rowIcon('key'),
    h('span', { class: 'row-label' }, 'Schlüssel'),
    h('input', {
      type: 'text',
      autocomplete: 'off',
      'aria-label': 'Schlüssel',
      autocapitalize: 'off',
      autocorrect: 'off',
      spellcheck: 'false',
      enterkeyhint: 'done',
      placeholder: 'hier einfügen',
      'aria-invalid': bad && 'true',
      value: typed ?? key,
      // Saved as it is typed, so that the test takes the first tap after pasting.
      oninput: (e) => {
        typed = e.target.value;
        // Another key is not tested: the row stays, so that nothing moves under the finger.
        if (app.state.ai.tested) unfolded = true;
        const next = typed.trim();
        if (!badKey() && next !== app.state.ai.key) app.saveAi({ ...app.state.ai, key: next });
        else app.render();
      },
      onblur: (e) => {
        if (badKey()) return;
        typed = null;
        e.target.value = app.state.ai.key;
      },
    }),
    bad && h('small', { class: 'field-error' }, 'Das kann kein Schlüssel sein. Kopier ihn noch einmal.'));
}

// What the test brought, below its button. The row is there before it, so that screen readers hear it appear; it
// takes no room while empty.
function testResult(app) {
  const test = testState();
  const session = test && !test.busy && app.state.sessions.find((s) => s.id === test.id);
  let content = null;
  if (test?.busy) content = h('p', { class: 'muted ai-progress' }, test.line);
  else if (test?.error) {
    content = [
      h('p', { class: 'field-error' }, test.error),
      // So that a screenshot tells what happened.
      test.tried?.length > 0 && h('p', { class: 'muted tried' },
        `Versucht: ${test.tried.map(({ name, result }) => `${name}: ${result}`).join(' · ')}`),
    ];
  } else if (test?.model && !session) {
    content = [
      h('p', null, `Funktioniert mit ${test.model}.`),
      h('p', { class: 'muted' }, 'Nach deinem ersten Training erscheinen hier die drei Punkte.'),
    ];
  } else if (session?.ai) {
    content = [
      h('p', null, `Funktioniert mit ${session.ai.model}. Zusammenfassung für „${session.routineName}“ vom ${formatDate(session.startedAt)}:`),
      summaryPoints(session.ai),
    ];
  }
  return [
    h('div', { class: 'test-result', role: 'status' }, content),
    session?.ai && !test.error && row('Training ansehen', () => app.nav.open({ tab: 'history', historyId: session.id }), { leads: true }),
  ];
}

// Rows of the AI group are told apart by name: patch() must not morph the key field into a row that appears.
const keyed = (key, node) => {
  node.dataset.key = key;
  return node;
};

function aiGroup(app) {
  const { on, key, tested } = app.state.ai;
  const test = testState();
  if (typed !== null && !badKey() && typed.trim() !== key) typed = null;
  // An answer nobody asked for here must not pull the part away from somebody looking at it.
  if (tested && wasTested === false && !justTested && looking()) unfolded = true;
  wasTested = tested;
  const works = on && tested && !badKey();
  const folded = works && !unfolded && !test?.error;
  const open = on && !folded;
  const [result, view] = testResult(app);
  const rows = [
    keyed('switch', switchRow('Nach jedem Training', on, (value) => {
      typed = null;
      unfolded = false;
      wasTested = null;
      app.saveAi({ ...app.state.ai, on: value });
    }, rowIcon('ai'))),
    on && (tested || unfolded) && foldRow({
      'data-key': 'fold',
      icon: rowIcon('details'),
      label: 'Schlüssel und Hinweise',
      small: !works ? null : folded && justTested ? '✓ Gerade geprüft, der Schlüssel geht' : 'Schlüssel funktioniert',
      open,
      disabled: !works,
      toggle: () => {
        unfolded = folded;
        // Folding puts the outcome of a test away as well.
        if (!folded) clearTest();
        app.render();
      },
    }),
    open && keyed('key', keyRow(app)),
    open && keyed('test', row(test?.busy ? 'Wird getestet …' : 'Mit letztem Training testen', () => testKey(() => passed(app)),
      { icon: 'test', disabled: !key || badKey() || !!test?.busy, busy: !!test?.busy })),
    // Also below the folded row: what the test has brought is to be seen.
    on && keyed('result', result),
    on && view && keyed('view', view),
    open && keyed('guide', row('Anleitung zum Schlüssel', keyGuide, { icon: 'guide', leads: true })),
  ];
  let notes = ['Eine KI von Google fasst jedes Training in drei Punkten zusammen: was gut lief, was auffällt und was beim nächsten Mal zählt. Kostenlos mit eigenem Schlüssel.'];
  if (folded) notes = ['Fasst jedes Training in drei Punkten zusammen.'];
  else if (on) {
    notes = [
      'Gesendet werden Übungen, Sätze, Gewichte, Wiederholungen und RIR dieses Trainings und der letzten Male, aber weder Körpergewicht noch Notizen. In der kostenlosen Stufe darf Google Eingaben je nach Land zum Verbessern seiner Produkte nutzen, auch Menschen können sie dann lesen. Bis die Antwort da ist, höchstens aber einen Tag, liegt die Anfrage bei Google. Danach löscht die App sie dort.',
      'Der Schlüssel bleibt auf diesem Gerät und kommt in keine Sicherung.',
    ];
  }
  return group('ai', 'KI-Zusammenfassung', rows, ...notes);
}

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
  key: ['gray', 'M15 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM11 13l-7.5 7.5M6.5 17.5L9 20M16.5 7.5h.01'],
  test: ['indigo', 'M5 12.5l4.5 4.5L19 7.5'],
  details: ['gray', 'M12 11v6M12 7h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  table: ['gray', 'M4 5h16v14H4zM4 10h16M10 5v14'],
  timer: ['orange', 'M12 9.5v4l2.5 2M12 21a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM9.5 2.5h5'],
  guide: ['orange', 'M9 8.5a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.3-1.6 2.5M12 18.5h.01'],
};

function rowIcon(name) {
  const [color, path] = ICONS[name];
  return h('span', { class: 'row-icon', vars: { '--icon': `var(--icon-${color})` }, 'aria-hidden': 'true' },
    svg('svg', { viewBox: '0 0 24 24' }, svg('path', { d: path })));
}

/**
 * A row of a group. `value` stands at the right and describes the row; `leads`: the tap opens something.
 */
function row(label, onclick, { icon, value, leads = false, danger = false, disabled = false, busy = false } = {}) {
  return h('button', {
    type: 'button',
    class: `${icon ? 'with-icon' : ''}${danger ? ' danger' : ''}`,
    onclick,
    disabled,
    'aria-busy': busy && 'true',
    'aria-labelledby': value && `${icon}-label`,
    'aria-describedby': value && `${icon}-value`,
  },
  icon && rowIcon(icon),
  h('span', { class: 'row-label', id: value && `${icon}-label` }, label),
  value && h('span', { class: 'row-value', id: `${icon}-value` }, value),
  leads && chevron());
}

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
    aiGroup(app),
    group('timer', 'Pausentimer', [
      row('Timer testen (10 s)', () => startRest(10), { icon: 'timer' }),
      isIos && row('Anleitung zum Einrichten', guide, { icon: 'guide', leads: true }),
    ], isIos
      ? 'Nach jedem Arbeitssatz außer dem letzten einer Übung startet der Timer des iPhones. Dafür brauchst du einmalig einen Kurzbefehl.'
      : 'Nach jedem Arbeitssatz außer dem letzten einer Übung läuft die Pause unten in der App, am Ende vibriert das Gerät. Lass die App dabei offen: Im Hintergrund oder bei gesperrtem Bildschirm vibriert es nicht.'),
    group('delete', 'Löschen', [
      row('Alle Trainings löschen', () => deleteAllSessions(app), { danger: true, disabled: empty }),
    ]),
    h('p', { class: 'muted group-note', 'data-key': 'note' },
      app.state.ai.on && app.state.ai.key
        ? 'Deine Daten sind nur auf diesem Gerät gespeichert, an Google geht nur der Auszug für die KI-Zusammenfassung.'
        : 'Alle Daten liegen nur auf diesem Gerät.',
      ' Wird die App vom Home-Bildschirm gelöscht oder geht das Gerät verloren, sind sie weg. Nur eine Sicherungsdatei schützt davor.'),
    h('p', { class: 'muted version', 'data-key': 'version' }, `Version ${BUILD}`),
  ];
}
