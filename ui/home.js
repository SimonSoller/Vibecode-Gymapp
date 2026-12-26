// Training tab without an active workout.
import {
  backupDue, createSession, estimateMinutes, formatNumber, parseBodyweight, readyToIncrease,
} from '../logic.js';
import { lastBodyweight } from '../sessions.js';
import { h, showError } from './dom.js';
import { backUp, createOwnPlan, importPlan, loadDemoPlan } from './actions.js';

/** @typedef {import('../types.js').App} App */

function backupReminder(app) {
  const { sessions, lastBackup, backupSnoozedUntil } = app.state;
  const count = backupDue(sessions, lastBackup, backupSnoozedUntil, Date.now());
  const trainings = count === 1 ? '1 Training' : `${count} Trainings`;
  return count > 0 && h('section', { class: 'card backup-reminder', 'data-key': 'backup-reminder' },
    h('h2', null, lastBackup ? `${trainings} seit der letzten Sicherung` : `${trainings}, noch keine Sicherung`),
    h('p', { class: 'muted' }, 'Deine Daten liegen nur auf diesem Gerät.'),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn', onclick: () => backUp(app) }, 'Jetzt sichern'),
      h('button', { type: 'button', class: 'btn quiet', onclick: () => app.snoozeBackup() }, 'Später')));
}

/** @param {App} app */
export function renderHome(app) {
  const { plan, sessions, ui } = app.state;
  const update = app.state.updateWaiting && h('section', { class: 'card', 'data-key': 'update' },
    h('h2', null, 'Update verfügbar'),
    h('p', { class: 'muted' }, 'Eine neue Version der App liegt bereit.'),
    h('button', { type: 'button', class: 'btn primary wide', onclick: () => app.installUpdate() }, 'Jetzt installieren'));

  if (!plan) {
    return [
      h('h1', { 'data-key': 'title' }, 'Training'),
      update,
      h('section', { class: 'card', 'data-key': 'empty' },
        h('p', null, 'Noch kein Trainingsplan vorhanden. Importiere deine plan.json oder probiere die App mit dem Demo-Plan aus.'),
        h('button', { type: 'button', class: 'btn primary wide', onclick: () => importPlan(app) }, 'Plan importieren'),
        h('button', { type: 'button', class: 'btn wide', onclick: () => loadDemoPlan(app) }, 'Demo-Plan laden'),
        h('button', { type: 'button', class: 'btn wide', onclick: () => createOwnPlan(app) }, 'Eigenen Plan erstellen')),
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
    h('fieldset', { class: 'card', 'data-key': 'routines' },
      h('legend', { class: 'sr-only' }, 'Routine wählen'),
      h('div', { class: 'title-row plan-name' },
        h('p', { class: 'muted' }, plan.name),
        h('button', {
          type: 'button', class: 'btn quiet', 'aria-label': 'Plan bearbeiten',
          // At the top level of the editor, wherever it was left.
          onclick: () => app.nav.open({ tab: 'data', editor: true, editRoutine: null, editExercise: null, editSlot: null }),
        }, 'Bearbeiten')),
      plan.routines.map((routine) => h('button', {
        type: 'button',
        class: 'btn choice wide',
        'data-key': `routine-${routine.id}`,
        'aria-pressed': String(routine.id === routineId),
        onclick: () => { ui.routineId = routine.id; app.render(); },
      }, h('span', null, routine.name), h('small', null, `ca. ${estimateMinutes(plan, routine.id)} Min.`)))),
    h('section', { class: 'card', 'data-key': 'body' },
      h('label', { class: 'field' },
        h('span', null, 'Körpergewicht (kg)'),
        h('input', {
          type: 'text',
          inputmode: 'decimal',
          autocomplete: 'off',
          value: bodyweight,
          placeholder: 'optional',
          oninput: (e) => { ui.bodyweight = e.target.value; app.render(); },
        })),
      h('small', null, 'Wird mit diesem Training gespeichert und fließt in die Auswertung ein.')),
    // Above the hints, so that the button keeps its place however long they are.
    h('button', { type: 'button', class: 'btn primary wide big', 'data-key': 'start', onclick: start }, 'Training starten'),
    ready.length > 0 && h('section', { class: 'card ready', 'data-key': 'ready' },
      h('h2', null, 'Steigerung steht an'),
      h('ul', null, ready.map((name) => h('li', null, name)))),
    backupReminder(app),
  ];
}
