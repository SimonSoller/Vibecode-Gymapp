// Training tab without an active workout.
import {
  backupDue, createSession, estimateMinutes, formatNumber, parseBodyweight, readyToIncrease,
} from '../logic.js';
import { lastBodyweight } from '../sessions.js';
import { h, showError } from './dom.js';
import { fieldRow, group, unbroken } from './parts.js';
import { backUp, createOwnPlan, importPlan, loadDemoPlan } from './actions.js';

/** @typedef {import('../types.js').App} App */

// A row that does something.
const action = (label, onclick, props) => h('button', { type: 'button', class: 'nav-row action', onclick, ...props }, label);

function backupReminder(app) {
  const { sessions, lastBackup, backupSnoozedUntil } = app.state;
  const count = backupDue(sessions, lastBackup, backupSnoozedUntil, Date.now());
  const trainings = count === 1 ? '1 Training' : `${count} Trainings`;
  return count > 0 && group('backup-reminder',
    unbroken(lastBackup ? `${trainings} seit der letzten Sicherung` : `${trainings}, noch keine Sicherung`),
    [action('Jetzt sichern', () => backUp(app)), action('Später', () => app.snoozeBackup())],
    'Deine Daten liegen nur auf diesem Gerät.');
}

/** @param {App} app */
export function renderHome(app) {
  const { plan, sessions, ui } = app.state;
  const update = app.state.updateWaiting && group('update', 'Update verfügbar',
    action('Jetzt installieren', () => app.installUpdate()), 'Eine neue Version der App liegt bereit.');

  if (!plan) {
    return [
      h('h1', { 'data-key': 'title' }, 'Training'),
      update,
      h('p', { 'data-key': 'empty' }, 'Noch kein Trainingsplan vorhanden. Importiere deine plan.json oder probiere die App mit dem Demo-Plan aus.'),
      h('button', { type: 'button', class: 'btn primary wide big', 'data-key': 'import', onclick: () => importPlan(app) }, 'Plan importieren'),
      group('other-ways', null, [
        action('Demo-Plan laden', () => loadDemoPlan(app)),
        action('Eigenen Plan erstellen', () => createOwnPlan(app)),
      ]),
      backupReminder(app),
    ];
  }

  const known = (id) => plan.routines.some((r) => r.id === id);
  const routineId = [ui.routineId, sessions[0]?.routineId].find(known) || plan.routines[0].id;
  const previous = lastBodyweight(sessions);
  const bodyweight = ui.bodyweight ?? (previous === null ? '' : formatNumber(previous));
  const ready = readyToIncrease(plan, routineId, sessions,
    { bodyweight: parseBodyweight(bodyweight), now: new Date().toISOString() });

  function start() {
    const weight = parseBodyweight(bodyweight);
    if (weight === undefined) {
      showError('Das Körpergewicht muss zwischen 30 und 300 kg liegen.');
      return;
    }
    app.startWorkout(createSession(plan, routineId, sessions, {
      id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      now: new Date().toISOString(),
      bodyweight: weight,
    }));
  }

  return [
    h('h1', { 'data-key': 'title' }, 'Training'),
    update,
    h('fieldset', { class: 'group', 'data-key': 'routines' },
      h('legend', { class: 'sr-only' }, 'Routine wählen'),
      h('h2', { class: 'group-title' }, plan.name),
      h('div', { class: 'rows' },
        plan.routines.map((routine) => h('label', { class: 'nav-row choice-row', 'data-key': `routine-${routine.id}` },
          h('input', {
            type: 'radio', name: 'routine', value: routine.id, checked: routine.id === routineId,
            onchange: () => { ui.routineId = routine.id; app.render(); },
          }),
          h('span', { class: 'stat-text' }, h('strong', null, routine.name), h('small', null, unbroken(`ca. ${estimateMinutes(plan, routine.id)} Min.`))),
          h('span', { class: 'check-mark', 'aria-hidden': 'true' }))),
        // At the top level of the editor, wherever it was left.
        action('Plan bearbeiten', () => app.nav.open({ tab: 'data', editor: true, editRoutine: null, editExercise: null, editSlot: null }),
          { 'data-key': 'edit' }))),
    group('body', null, fieldRow('Körpergewicht', 'Körpergewicht (kg)', 'kg', {
      inputmode: 'decimal',
      value: bodyweight,
      placeholder: 'optional',
      oninput: (e) => { ui.bodyweight = e.target.value; app.render(); },
    }), 'Wird mit diesem Training gespeichert und fließt in die Auswertung ein.'),
    // Above the hints, so that the button keeps its place however long they are.
    h('button', { type: 'button', class: 'btn primary wide big', 'data-key': 'start', onclick: start }, 'Training starten'),
    ready.length > 0 && h('section', { class: 'group', 'data-key': 'ready' },
      h('h2', { class: 'group-title' }, 'Steigerung steht an'),
      h('ul', { class: 'rows' }, ready.map((name) => h('li', { class: 'plain-row' }, name)))),
    backupReminder(app),
  ];
}
