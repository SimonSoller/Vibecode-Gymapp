// Training tab without an active workout.
import {
  backupDue, createSession, estimateMinutes, formatNumber, paceOf, parseBodyweight, readyToIncrease, roundedMinutes,
} from '../logic.js';
import { plannedCount } from '../progression.js';
import { isCardio, lastBodyweight } from '../sessions.js';
import { limitFor, shortenRoutine, trainingMinutes } from '../shorten.js';
import { h, showError } from './dom.js';
import { chevron, fieldRow, group, unbroken } from './parts.js';
import { exercisesText, setsText, timeSheet, timesBelow, todayText, walkText } from './shorten.js';
import { backUp, createOwnPlan, importPlan, loadDemoPlan } from './actions.js';

/** @typedef {import('../types.js').App} App */

// A row that does something.
const action = (label, onclick, props) => h('button', { type: 'button', class: 'nav-row action', onclick, ...props }, label);

function backupReminder(app) {
  const { sessions, lastBackup, backupSnoozedUntil, notBackedUp } = app.state;
  const count = backupDue(sessions, lastBackup, backupSnoozedUntil, Date.now(), notBackedUp);
  const trainings = count === 1 ? '1 Training' : `${count} Trainings`;
  return count > 0 && group('backup-reminder',
    unbroken(lastBackup ? `${trainings} seit der letzten Sicherung` : `${trainings}, noch keine Sicherung`),
    [action('Jetzt sichern', () => backUp(app)), action('Später', () => app.snoozeBackup())],
    'Deine Daten liegen nur auf diesem Gerät.');
}

// The shortest time for a whole workout that can be chosen, in minutes.
const LEAST = 15;

// What comes out of the time, in one line.
function outcome(slots, today, minutes) {
  const count = today.sets.filter(Boolean).length;
  const total = today.sets.reduce((sum, n) => sum + n, 0);
  const whole = today.sets.every((n, i) => n === slots[i].planned) && !today.walk;
  // Without a limit and with nothing left out, there is nothing to say about the time.
  if (whole && minutes === null) return `Ganzes Training · ${exercisesText(count)} · ${setsText(total)}`;
  if (!today.fits) return `Zu lang: ca.\u00a0${Math.round(today.seconds / 60)} statt ${minutes} Min.`;
  if (whole) return 'Das ganze Training passt.';
  if (!count) return 'Keine Übung für heute ausgewählt.';
  // Without a limit the same number as in the sheet.
  const took = minutes === null ? roundedMinutes(today.seconds) : Math.round(today.seconds / 60);
  return `${count} von ${exercisesText(slots.length)} · ${setsText(total)} · ca.\u00a0${took} Min.`;
}

// The row that leads to the sheet with the time.
const timeRow = (minutes, open) => {
  const value = minutes === null ? 'egal' : `${minutes} Min.`;
  return h('button', {
    type: 'button', class: 'nav-row', 'data-key': 'time', 'aria-haspopup': 'dialog', 'aria-label': `Zeit heute: ${value}`, onclick: open,
  }, h('span', { class: 'row-label' }, 'Zeit heute'), h('span', { class: 'row-value' }, value), chevron());
};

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
  const slots = plan.routines.find((r) => r.id === routineId).blocks.flatMap((block) => block.slots).map((slot) => {
    const exercise = plan.exercises.find((e) => e.id === slot.exerciseId);
    return { exercise, planned: plannedCount(exercise, slot.setCount) };
  });
  const shortened = (minutes, force) => shortenRoutine(plan, routineId, sessions, minutes,
    { overrides: app.state.muscles, force });
  const pace = paceOf(sessions);
  const estimate = estimateMinutes(plan, routineId, pace);
  const limit = limitFor(ui.minutes, estimate);
  const today = shortened(limit, ui.force);
  const names = new Set(slots.filter((slot, i) => today.sets[i]).map((slot) => slot.exercise.name));
  const ready = readyToIncrease(plan, routineId, sessions,
    { bodyweight: parseBodyweight(bodyweight), now: new Date().toISOString() }).filter((name) => names.has(name));

  async function chooseTime() {
    const choice = await timeSheet({
      title: 'Zeit heute',
      ok: 'Fertig',
      minutes: limit,
      force: ui.force,
      least: LEAST,
      whole: true,
      top: estimate,
      times: timesBelow(estimate, 10, LEAST),
      preview: (minutes, force) => {
        const found = shortened(minutes, force);
        return {
          line: outcome(slots, found, minutes),
          found,
          valid: found.sets.some(Boolean),
          rows: slots.map(({ exercise, planned }, i) => {
            const n = found.sets[i];
            const short = found.walk?.[i] ?? null;
            let text = 'heute nicht';
            if (n && isCardio(exercise)) {
              const length = planned * exercise.range[0];
              text = walkText(short ?? length, length);
            } else if (n) text = todayText(n, planned);
            return {
              key: `slot-${i}`,
              id: exercise.id,
              name: exercise.name,
              text,
              on: n > 0,
              changed: n > 0 && (n < planned || short !== null),
            };
          }),
        };
      },
    });
    if (!choice) return;
    ui.minutes = choice.minutes;
    ui.force = choice.force;
    app.render();
  }

  function start() {
    const weight = parseBodyweight(bodyweight);
    if (weight === undefined) {
      showError('Das Körpergewicht muss zwischen 30 und 300 kg liegen.');
      return;
    }
    if (!today.sets.some(Boolean)) {
      showError('Für heute ist keine Übung ausgewählt.');
      return;
    }
    app.startWorkout(createSession(plan, routineId, sessions, {
      id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      now: new Date().toISOString(),
      bodyweight: weight,
      // Only a routine that was cut is marked as such.
      minutes: trainingMinutes(limit, today, slots.map((slot) => slot.planned)),
    }, today.sets, today.walk));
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
            onchange: () => { ui.routineId = routine.id; ui.force = {}; app.render(); },
          }),
          h('span', { class: 'stat-text' }, h('strong', null, routine.name), h('small', null, unbroken(`ca. ${estimateMinutes(plan, routine.id, pace)} Min.`))),
          h('span', { class: 'check-mark', 'aria-hidden': 'true' }))),
        // At the top level of the editor, wherever it was left.
        action('Plan bearbeiten', () => app.nav.open({ tab: 'data', editor: true, editRoutine: null, editExercise: null, editSlot: null }),
          { 'data-key': 'edit' }))),
    h('section', { class: 'group', 'data-key': 'body' },
      h('div', { class: 'rows' },
        fieldRow('Körpergewicht', 'Körpergewicht (kg)', 'kg', {
          inputmode: 'decimal',
          value: bodyweight,
          placeholder: 'optional',
          oninput: (e) => { ui.bodyweight = e.target.value; app.render(); },
        }),
        timeRow(limit, chooseTime)),
      // Never empty, so that the button below does not move.
      h('p', { class: 'group-note outcome', 'aria-live': 'polite' }, unbroken(outcome(slots, today, limit)))),
    // Above the hints, so that the button keeps its place however long they are.
    h('button', { type: 'button', class: 'btn primary wide big', 'data-key': 'start', onclick: start }, 'Training starten'),
    ready.length > 0 && h('section', { class: 'group', 'data-key': 'ready' },
      h('h2', { class: 'group-title' }, 'Steigerung steht an'),
      h('ul', { class: 'rows' }, ready.map((name) => h('li', { class: 'plain-row' }, name)))),
    backupReminder(app),
  ];
}
