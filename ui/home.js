// Training tab without an active workout.
import {
  backupDue, createSession, estimateMinutes, formatNumber, paceOf, parseBodyweight, readyToIncrease,
} from '../logic.js';
import { plannedCount } from '../progression.js';
import { lastBodyweight } from '../sessions.js';
import { shortenRoutine } from '../shorten.js';
import { h, showError } from './dom.js';
import { fieldRow, group, unbroken } from './parts.js';
import {
  exerciseChoice, exercisesText, minutesStepper, setsText, settledMinutes, todayText, typedMinutes,
} from './shorten.js';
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

// The shortest time for a whole workout that can be chosen, in minutes.
const LEAST = 15;

function timeRow(app, estimate) {
  const { ui } = app.state;
  return minutesStepper({
    label: 'Zeit heute',
    below: h('small', { class: 'stepper-unit' }, 'Minuten'),
    text: ui.minutes,
    min: LEAST,
    unlimited: { estimate },
    set: (text) => { ui.minutes = text; app.render(); },
  });
}

// What comes out of the time, in one line.
function outcome(slots, today, minutes) {
  if (!today) return `Ganzes Training · ${exercisesText(slots.length)} · ${setsText(slots.reduce((sum, slot) => sum + slot.planned, 0))}`;
  const count = today.sets.filter(Boolean).length;
  if (!today.fits) return `Zu lang: ca.\u00a0${Math.round(today.seconds / 60)} statt ${minutes} Min.`;
  if (today.sets.every((n, i) => n === slots[i].planned)) return 'Das ganze Training passt.';
  if (!count) return 'Keine Übung für heute ausgewählt.';
  const total = today.sets.reduce((sum, n) => sum + n, 0);
  return `${count} von ${exercisesText(slots.length)} · ${setsText(total)} · ca.\u00a0${Math.round(today.seconds / 60)} Min.`;
}

function todayList(app, slots, today) {
  const { ui } = app.state;
  return exerciseChoice({
    title: 'Heute im Training',
    reset: Object.keys(ui.force).length ? () => { ui.force = {}; app.render(); } : null,
    rows: slots.map(({ exercise, planned }, i) => ({
      key: `slot-${i}`,
      name: exercise.name,
      text: today.sets[i] ? todayText(today.sets[i], planned) : 'heute nicht',
      on: today.sets[i] > 0,
      toggle: (on) => { ui.force[exercise.id] = on; app.render(); },
    })),
  });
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
  const slots = plan.routines.find((r) => r.id === routineId).blocks.flatMap((block) => block.slots).map((slot) => {
    const exercise = plan.exercises.find((e) => e.id === slot.exerciseId);
    return { exercise, planned: plannedCount(exercise, slot.setCount) };
  });
  const shortened = (minutes) => (minutes === null ? null
    : shortenRoutine(plan, routineId, sessions, minutes, { overrides: app.state.muscles, force: ui.force }));
  const pace = paceOf(sessions);
  const minutes = typedMinutes(ui.minutes, LEAST);
  const today = shortened(minutes);
  // Also while something is chosen by hand, so that it can be taken back.
  const listed = !!today && (Object.keys(ui.force).length > 0 || today.sets.some((n, i) => n < slots[i].planned));
  const names = new Set(slots.filter((slot, i) => !today || today.sets[i]).map((slot) => slot.exercise.name));
  const ready = readyToIncrease(plan, routineId, sessions,
    { bodyweight: parseBodyweight(bodyweight), now: new Date().toISOString() }).filter((name) => names.has(name));

  function start() {
    const weight = parseBodyweight(bodyweight);
    if (weight === undefined) {
      showError('Das Körpergewicht muss zwischen 30 und 300 kg liegen.');
      return;
    }
    // The field may not have been left: what it holds counts as if it had.
    const chosen = typedMinutes(settledMinutes(ui.minutes, LEAST), LEAST);
    const counts = shortened(chosen)?.sets;
    if (counts && !counts.some(Boolean)) {
      showError('Für heute ist keine Übung ausgewählt.');
      return;
    }
    app.startWorkout(createSession(plan, routineId, sessions, {
      id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      now: new Date().toISOString(),
      bodyweight: weight,
      // Only a routine that was cut is marked as such.
      minutes: counts?.some((n, i) => n < slots[i].planned) ? chosen : undefined,
    }, counts));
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
        timeRow(app, estimateMinutes(plan, routineId, pace))),
      // Never empty, so that the button below does not move.
      h('p', { class: 'group-note outcome', 'aria-live': 'polite' }, unbroken(outcome(slots, today, minutes)))),
    // Above the hints, so that the button keeps its place however long they are.
    h('button', { type: 'button', class: 'btn primary wide big', 'data-key': 'start', onclick: start }, 'Training starten'),
    listed && todayList(app, slots, today),
    ready.length > 0 && h('section', { class: 'group', 'data-key': 'ready' },
      h('h2', { class: 'group-title' }, 'Steigerung steht an'),
      h('ul', { class: 'rows' }, ready.map((name) => h('li', { class: 'plain-row' }, name)))),
    backupReminder(app),
  ];
}
