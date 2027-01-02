// The one change of the plan the AI may advise with a summary: whether it holds, what it does to the plan and
// its wording. Pure; the answer of the AI is never trusted.
import { LIMITS } from './formats.js';
import { formatClock } from './logic.js';
import { setSlotCount, updateExercise } from './plan.js';
import { plannedCount } from './progression.js';
import { entriesOf, exerciseIds, isCardio, oldestFirst } from './sessions.js';

/** @typedef {import('./types.js').Change} Change */
/** @typedef {import('./types.js').Entry} Entry */
/** @typedef {import('./types.js').Plan} Plan */
/** @typedef {import('./types.js').Session} Session */

const MIN_TRAININGS = 3; // with the exercise, before anything is changed
const REST = { min: 30, max: 300, step: 15, away: 60 };
const RANGE_AWAY = { reps: 5, seconds: 15 };

/** Where the plan's routine has the exercise, as a slot's own or as an alternative, or null. */
export function placeOf(plan, routineId, exerciseId) {
  const exercise = plan?.exercises.find((e) => e.id === exerciseId);
  const blocks = exercise && plan.routines.find((r) => r.id === routineId)?.blocks;
  for (const [b, block] of (blocks || []).entries()) {
    for (const [s, slot] of block.slots.entries()) {
      if (slot.exerciseId === exerciseId || slot.alternatives.includes(exerciseId)) return { exercise, slot, b, s };
    }
  }
  return null;
}

// What a change of this kind is about, as {value, to}.
const current = (kind, { exercise, slot }) => {
  if (kind === 'sets') return { value: plannedCount(exercise, slot.setCount) };
  if (kind === 'rest') return { value: exercise.restSeconds };
  return { value: exercise.range[0], to: exercise.range[1] };
};
// The sets of a shortened training are not those of the plan: then `from`, or else nothing to compare with.
const atTraining = ({ kind, value, from }, session, entry) => {
  if (kind === 'sets') return { value: session.minutes ? from ?? value : entry.plannedSets };
  if (kind === 'rest') return { value: entry.restSeconds };
  return { value: entry.range[0], to: entry.range[1] };
};
const same = (a, b) => a.value === b.value && a.to === b.to;

const trained = (session, id) => entriesOf(session)
  .some((e) => e.exerciseId === id && e.sets.some((s) => s.type === 'work' && s.done));

/**
 * The place of an exercise whose plan may be changed after a training: that training's routine still has it,
 * counted the same way, and it has been done often enough. Null otherwise, and always for a walk.
 * @param {Plan | null} plan
 * @param {Session[]} upTo oldest first, ending with that training
 * @param {string} exerciseId
 */
export function changeable(plan, upTo, exerciseId) {
  const session = upTo.at(-1);
  const at = placeOf(plan, session.routineId, exerciseId);
  const entry = entriesOf(session).find((e) => e.exerciseId === exerciseId);
  return at && !isCardio(at.exercise) && entry?.metric === at.exercise.metric
    && upTo.filter((s) => trained(s, exerciseId)).length >= MIN_TRAININGS ? at : null;
}

/**
 * The advised change as it is kept, or null if anything about it does not hold.
 * @param {any} raw as answered: { kind, exercise: number in the prompt, value, to }
 * @param {{ plan: Plan | null, sessions: Session[] }} data
 * @param {string} sessionId
 * @returns {Change | null}
 */
export function checkChange(raw, { plan, sessions }, sessionId) {
  const sorted = oldestFirst(sessions);
  const index = sorted.findIndex((s) => s.id === sessionId);
  const session = sorted[index];
  const { kind, exercise: number, value, to } = raw ?? {};
  if (!session || !['sets', 'rest', 'range'].includes(kind) || !Number.isInteger(number) || !Number.isInteger(value)) return null;
  const exerciseId = exerciseIds(session)[number - 1];
  const at = exerciseId && changeable(plan, sorted.slice(0, index + 1), exerciseId);
  if (!at) return null;

  const now = current(kind, at);
  let change = { exerciseId, kind, value };
  if (kind === 'sets') {
    if (Math.abs(value - now.value) !== 1 || value < 1 || value > LIMITS.sets) return null;
  } else if (kind === 'rest') {
    change.value = Math.round(value / REST.step) * REST.step;
    if (change.value < REST.min || change.value > REST.max || Math.abs(change.value - now.value) > REST.away) return null;
  } else {
    const away = RANGE_AWAY[at.exercise.metric];
    if (!Number.isInteger(to) || value < 1 || to > LIMITS.range || value >= to
      || Math.abs(value - now.value) > away || Math.abs(to - now.to) > away) return null;
    change = { ...change, to };
  }
  if (same(now, change)) return null;
  // What a shortened training had is not what was planned, so that is kept for the wording later.
  return kind === 'sets' && session.minutes ? { ...change, from: now.value } : change;
}

/**
 * The plan with the change, or the same plan if it cannot be made. The number of sets changes where the
 * routine takes it from: the slot's own, else the exercise's.
 * @param {Plan} plan @param {string} routineId @param {Change} change @returns {Plan}
 */
export function applyChange(plan, routineId, { exerciseId, kind, value, to }) {
  const at = placeOf(plan, routineId, exerciseId);
  if (!at) return plan;
  if (kind === 'rest') return updateExercise(plan, exerciseId, { restSeconds: value });
  if (kind === 'range') return updateExercise(plan, exerciseId, { range: [value, to] });
  const { exercise, slot, b, s } = at;
  const most = exercise.sets.length;
  if (slot.setCount === null) return updateExercise(plan, exerciseId, { sets: value });
  if (value <= most) return setSlotCount(plan, routineId, b, s, value === most ? null : value);
  // More than the exercise has: both have to give way.
  return setSlotCount(updateExercise(plan, exerciseId, { sets: value }), routineId, b, s, null);
}

// What else changes: nothing, some of the other routines with the exercise, or all of them.
function reach(before, after, routineId, { exerciseId, kind }) {
  const others = before.routines.filter((r) => r.id !== routineId && placeOf(before, r.id, exerciseId));
  const changed = others.filter((r) => !same(current(kind, placeOf(before, r.id, exerciseId)),
    current(kind, placeOf(after, r.id, exerciseId))));
  if (!changed.length) return '';
  return changed.length === others.length ? ' · in allen Routinen' : ' · auch in anderen Routinen';
}

function words(kind, from, target, metric) {
  const arrow = (a, b) => (a === b ? b : `${a} → ${b}`);
  if (kind === 'sets') return `${arrow(from.value, target.value)} ${target.value === 1 ? 'Arbeitssatz' : 'Arbeitssätze'}`;
  if (kind === 'rest') return `Pause ${arrow(formatClock(from.value), formatClock(target.value))} min`;
  const range = ({ value, to }) => `${value}–${to}`;
  return `${arrow(range(from), range(target))} ${metric === 'seconds' ? 's' : 'Wdh'}`;
}

/**
 * What to show of the change kept with a training: { text, done: the plan has it already }. Null without one,
 * once the exercise was trained again, or if the plan no longer has a place for it.
 * @param {{ plan: Plan | null, sessions: Session[] }} data
 * @param {Session} session
 */
export function adviceOf({ plan, sessions }, session) {
  const change = session.ai?.change;
  if (!change) return null;
  const { exerciseId, kind } = change;
  const sorted = oldestFirst(sessions);
  const later = sorted.slice(sorted.findIndex((s) => s.id === session.id) + 1);
  if (later.some((s) => exerciseIds(s).includes(exerciseId))) return null;
  const at = placeOf(plan, session.routineId, exerciseId);
  const entry = entriesOf(session).find((e) => e.exerciseId === exerciseId);
  if (!at || isCardio(at.exercise) || entry?.metric !== at.exercise.metric) return null;
  const now = current(kind, at);
  const done = same(now, change);
  const next = done ? plan : applyChange(plan, session.routineId, change);
  if (!done && next === plan) return null;
  // Once done, the line keeps what it was before the training, so that it reads as before the tap.
  const from = done ? atTraining(change, session, entry) : now;
  const before = done ? applyChange(plan, session.routineId, { ...change, ...from }) : plan;
  return {
    done,
    text: `${at.exercise.name}: ${words(kind, from, change, at.exercise.metric)}${reach(before, next, session.routineId, change)}`,
  };
}
