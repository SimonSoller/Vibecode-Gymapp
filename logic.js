// Workouts, warm-ups and formatting: no DOM, storage, clock or randomness. Suggestions: progression.js.
import { LIMITS, two } from './formats.js';
import {
  ASSUMED_BODYWEIGHT, getHistory, nextWeight, plannedCount, suggestSets, updateSuggestions,
} from './progression.js';
import { DAY, dropOwnMarks, entriesOf, isCardio, lastBodyweight, perSessions, sortedByStart } from './sessions.js';
import { bodyweightShare, effectiveLoad } from './stats.js';

/** @typedef {import('./types.js').Active} Active */
/** @typedef {import('./types.js').Entry} Entry */
/** @typedef {import('./types.js').Exercise} Exercise */
/** @typedef {import('./types.js').Plan} Plan */
/** @typedef {import('./types.js').Session} Session */
/** @typedef {import('./types.js').SessionSlot} SessionSlot */
/** @typedef {import('./types.js').Values} Values */
/** @typedef {import('./types.js').LibraryItem} LibraryItem */
/** @typedef {import('./types.js').LoadType} LoadType */
/** @typedef {import('./types.js').Metric} Metric */
/** @typedef {import('./types.js').WorkoutSet} WorkoutSet */

const round3 = (n) => Math.round(n * 1000) / 1000;
const time = (iso) => Date.parse(iso) || 0;

// Warm-up sets as [share of the working load, repetitions].
/** @type {Record<number, number[][]>} */
const WARMUPS = {
  1: [[0.6, 5]],
  2: [[0.5, 5], [0.75, 3]],
  3: [[0.4, 8], [0.6, 5], [0.8, 3]],
};
const DEFAULT_STEP = 2.5;

// From 40 to 85 % with repetitions falling from 8 to 2.
const ramp = (count) => Array.from({ length: count }, (_, i) => {
  const t = i / (count - 1);
  return [0.4 + 0.45 * t, Math.round(8 - 6 * t)];
});

const nearest = (list, target) => list.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));

/**
 * `count` warm-up sets {weight, value} leading up to `workWeight`. Percentages refer to the load really
 * moved; the result is again added weight or assistance. `used` lists weights ever used with the exercise.
 */
export function suggestWarmup(exercise, count, workWeight, { bodyweight = null, used = [] } = {}) {
  const { loadType, metric, range, weights } = exercise;
  const step = exercise.weightStep || DEFAULT_STEP;
  const work = workWeight > 0 && Number.isFinite(workWeight) ? workWeight : 0;
  const body = bodyweight > 0 ? bodyweight : ASSUMED_BODYWEIGHT;
  const share = bodyweightShare(exercise.name);
  const workLoad = effectiveLoad(loadType, work, body, share);
  const heavier = (a, b) => (loadType === 'assisted' ? a < b : a > b);
  // Warm-ups stay at least one step below the working weight, if there is such a step.
  let limit = nextWeight({ ...exercise, weightStep: step }, work, -1);
  if (loadType === 'external' && limit <= 0) limit = work;

  const round = (target) => {
    if (weights?.length) return nearest(weights, target);
    const near = used.filter((w) => Math.abs(w - target) <= step + 1e-6);
    if (near.length) return nearest(near, target);
    const multiple = round3(Math.round(target / step) * step);
    // An external weight of nothing is no warm-up.
    return loadType === 'external' && !multiple && target > 0 ? step : multiple;
  };

  let before = null;
  return (WARMUPS[count] ?? ramp(count)).map(([percent, reps]) => {
    const load = percent * workLoad;
    let weight = load;
    if (loadType === 'bodyweight') weight = Math.max(0, load - body * share);
    else if (loadType === 'assisted') weight = Math.max(0, body * share - load);
    weight = round(weight);
    if (heavier(weight, limit)) weight = limit;
    if (before !== null && heavier(before, weight)) weight = before;
    before = weight;
    return { weight, value: metric === 'seconds' ? Math.max(1, Math.round(range[0] / 2)) : reps };
  });
}

function warmupFor(exercise, count, workWeight, sessions, bodyweight) {
  const used = sessions.flatMap(entriesOf)
    .filter((e) => e.exerciseId === exercise.id && e.loadType === exercise.loadType)
    .flatMap((e) => e.sets.filter((s) => s.done).map((s) => s.weight));
  return suggestWarmup(exercise, count, workWeight, { bodyweight: bodyweight ?? lastBodyweight(sessions), used });
}

/**
 * Brings the warm-up sets in line with the first work set, as long as nothing is done. Sets changed by
 * hand, recognisable by differing from their suggestion, keep their values; then none of them follows.
 * @param {Entry} entry
 * @param {Exercise | null} exercise
 * @param {Session[]} sessions
 * @param {number | null} bodyweight
 */
export function followWarmup(entry, exercise, sessions, bodyweight) {
  const warmups = entry.sets.filter((s) => s.type === 'warmup');
  const first = entry.sets.find((s) => s.type === 'work');
  if (!exercise || !first || entry.sets.some((s) => s.done) || !warmups.every((s) => s.suggestion)) return;
  const untouched = warmups.every((s) => s.weight === s.suggestion.weight && s.value === s.suggestion.value);
  const next = warmupFor(exercise, warmups.length, first.weight, sessions, bodyweight);
  warmups.forEach((set, i) => {
    set.suggestion = next[i];
    if (untouched) Object.assign(set, next[i]);
  });
}

/**
 * @param {Exercise} exercise
 * @param {number | null | undefined} setCount
 * @param {Session[]} sessions
 * @param {{ bodyweight?: number | null, now?: string }} [options] `now`: start of the workout
 * @returns {Entry}
 */
export function createEntry(exercise, setCount, sessions, { bodyweight = null, now } = {}) {
  const count = plannedCount(exercise, setCount);
  const history = getHistory(sessions, exercise.id);
  const options = { setCount, now, bodyweight: bodyweight ?? lastBodyweight(sessions) };
  // Sets start with what was done last time; a suggestion is only offered, and a walk has none.
  const from = (list, i) => list.find((e) => e.sets[i])?.sets[i] ?? list[0]?.sets.at(-1);
  // The minutes of a walk in a shortened training were cut on purpose: they are not taken along, its level is.
  const full = isCardio(exercise) ? getHistory(sessions.filter((s) => !s.minutes), exercise.id) : history;
  const filled = (i, otherwise) => {
    const last = from(history, i) ?? otherwise;
    return isCardio(exercise) ? { weight: last.weight, value: from(full, i)?.value ?? exercise.range[0] } : last;
  };
  const set = (i, otherwise, action, suggestion, previous) => {
    const { weight, value } = filled(i, otherwise);
    return { type: /** @type {const} */ ('work'), weight, value, rir: null, done: false, action, suggestion, previous };
  };
  /** @type {WorkoutSet[]} */
  const work = isCardio(exercise)
    ? Array.from({ length: count }, (_, i) => set(i, { weight: exercise.startWeight, value: exercise.range[0] },
      null, null, history[0]?.sets[i] ? { ...history[0].sets[i] } : null))
    : suggestSets(exercise, history, options).map((s, i) => {
      const suggestion = { weight: s.weight, value: s.value };
      return set(i, suggestion, s.action, suggestion, s.previous);
    });
  /** @type {WorkoutSet[]} */
  const warmup = warmupFor(exercise, exercise.warmup.length, work[0].weight, sessions, bodyweight)
    .map((suggestion) => ({
      type: 'warmup', ...suggestion, rir: null, done: false, action: null, suggestion, previous: null,
    }));
  const last = sortedByStart(sessions).flatMap(entriesOf).find((e) => e.exerciseId === exercise.id);
  return {
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    loadType: exercise.loadType,
    metric: exercise.metric,
    range: [...exercise.range],
    restSeconds: exercise.restSeconds,
    plannedSets: count,
    note: last?.note || exercise.note,
    sets: [...warmup, ...work],
  };
}

const findExercise = (plan, id) => plan.exercises.find((e) => e.id === id);

/**
 * @param {Plan} plan
 * @param {string} routineId
 * @param {Session[]} sessions
 * @param {{ id: string, now: string, bodyweight?: number | null, minutes?: number }} start `minutes`: the time
 *   the routine was cut to
 * @param {number[]} [counts] work sets per slot of the routine, in order, for a shortened workout (see
 *   shorten.js): a slot with 0 is left out, and so is a block without slots
 * @param {(number | null)[]} [walk] the minutes of each shortened walk, also in that order
 * @returns {Session}
 */
export function createSession(plan, routineId, sessions, { id, now, bodyweight, minutes }, counts, walk) {
  const routine = plan.routines.find((r) => r.id === routineId);
  if (!routine) throw new Error(`Unknown routine: ${routineId}`);
  return {
    schemaVersion: 1,
    id,
    startedAt: now,
    endedAt: null,
    planName: plan.name,
    routineId: routine.id,
    routineName: routine.name,
    bodyweight: bodyweight ?? null,
    ...(minutes && { minutes }),
    blocks: sessionBlocks(plan, routine, sessions, { bodyweight, now }, { counts, walk, short: !!minutes }),
  };
}

function sessionBlocks(plan, routine, sessions, start, { counts, walk, short }) {
  let index = 0;
  return routine.blocks.map((block) => ({
    slots: block.slots.flatMap((slot) => {
      const at = index++;
      const count = counts?.[at];
      if (count === 0) return [];
      const exercise = findExercise(plan, slot.exerciseId);
      // A shortened number stays with the slot, so that an alternative gets as many sets.
      const setCount = count < plannedCount(exercise, slot.setCount) ? count : slot.setCount;
      const entry = createEntry(exercise, setCount, sessions, start);
      // A shortened training takes no longer for walking than planned, even if the last walk was longer.
      if (short && isCardio(exercise)) {
        entry.sets = capSets(entry.sets, walk?.[at] ?? entry.plannedSets * exercise.range[0]);
      }
      return [{ options: [slot.exerciseId, ...slot.alternatives], setCount, entry }];
    }),
  })).filter((block) => block.slots.length);
}

/**
 * Names of the routine's primary exercises for which a weight increase is due.
 * @param {Plan} plan @param {string} routineId @param {Session[]} sessions
 * @param {{ bodyweight?: number | null, now?: string }} [options] as for a workout started now
 * @returns {string[]}
 */
export function readyToIncrease(plan, routineId, sessions, { bodyweight = null, now } = {}) {
  const routine = plan.routines.find((r) => r.id === routineId);
  const options = { now, bodyweight: bodyweight ?? lastBodyweight(sessions) };
  const names = new Set();
  for (const slot of routine?.blocks.flatMap((b) => b.slots) ?? []) {
    const exercise = findExercise(plan, slot.exerciseId);
    const suggestions = suggestSets(exercise, getHistory(sessions, exercise.id), { ...options, setCount: slot.setCount });
    if (suggestions.some((s) => s.action === 'increase')) names.add(exercise.name);
  }
  return [...names];
}

/** The minutes of walking sets cut to `minutes` in all, the first ones first. @param {number[]} values */
export function capMinutes(values, minutes) {
  let left = minutes;
  return values.map((value) => {
    const take = Math.min(value, left);
    left -= take;
    return take;
  }).filter((value) => value > 0);
}

/**
 * The work sets of a walk with its open ones cut to `minutes` in all, the first ones first; done ones stay.
 * Changed sets are copies.
 * @param {WorkoutSet[]} sets @param {number} minutes @returns {WorkoutSet[]}
 */
export function capSets(sets, minutes) {
  const values = capMinutes(sets.filter((s) => !s.done).map((s) => s.value), minutes);
  let next = 0;
  return sets.flatMap((set) => {
    if (set.done) return [set];
    const value = values[next++];
    if (value === undefined) return [];
    return [value === set.value ? set : { ...set, value }];
  });
}

// Rough durations, for the estimate of a routine and of what is left of a running workout.
export const GENERAL_WARMUP_SECONDS = 180;

/**
 * One set with what follows it: 1 min for a warmup set, else 45 s (or the longest hold) and the rest. A walk
 * takes its minutes: `minutes` of the set, or else the planned ones. The pace never applies to them.
 * @param {{ metric: Metric, range: number[], restSeconds: number }} exercise or entry
 * @param {'warmup' | 'work'} type
 * @param {number} [minutes] the value of the set, only read for a walk
 */
export function setSeconds(exercise, type, minutes) {
  const { metric, range, restSeconds } = exercise;
  if (isCardio(exercise)) return (minutes ?? range[1]) * 60;
  if (type === 'warmup') return 60;
  return (metric === 'seconds' ? range[1] : 45) + restSeconds;
}

/**
 * Seconds of an exercise with `count` work sets: its warmup sets and these.
 * @param {Exercise} exercise @param {number} count
 */
export const slotSeconds = (exercise, count) => exercise.warmup.length * setSeconds(exercise, 'warmup')
  + count * setSeconds(exercise, 'work');

// How long trainings really take compared with the estimate, from the last ones.
const PACE = { trainings: 8, least: 4, sets: 5, from: 0.5, to: 2, even: 0.1, min: 0.75, max: 1.5 };

// Real duration of a training / what the app would have estimated for its done sets, or null if it says nothing.
function paceRatio(session) {
  let seconds = GENERAL_WARMUP_SECONDS;
  let work = 0;
  let walked = 0; // its minutes say nothing about the pace: taken off both sides
  for (const entry of entriesOf(session)) {
    for (const set of entry.sets) {
      if (!set.done) continue;
      if (isCardio(entry)) walked += setSeconds(entry, set.type, set.value);
      else {
        seconds += setSeconds(entry, set.type);
        if (set.type === 'work') work += 1;
      }
    }
  }
  const ratio = ((Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 1000 - walked) / seconds;
  return work >= PACE.sets && ratio >= PACE.from && ratio <= PACE.to ? ratio : null;
}

/**
 * The factor every estimate of a duration is multiplied with: the median ratio of the last trainings, or 1
 * if there are too few or they are close to the estimate. Cached per list of sessions.
 * @type {(sessions: Session[]) => number}
 */
export const paceOf = perSessions((sessions) => {
  const ratios = sortedByStart(sessions).filter((s) => s.endedAt).slice(0, PACE.trainings).map(paceRatio)
    .filter((ratio) => ratio !== null).sort((a, b) => a - b);
  if (ratios.length < PACE.least) return 1;
  const half = ratios.length >> 1;
  const median = ratios.length % 2 ? ratios[half] : (ratios[half - 1] + ratios[half]) / 2;
  // The margin keeps a floating point error from moving a value on the border.
  if (Math.abs(median - 1) <= PACE.even + 1e-9) return 1;
  return Math.min(PACE.max, Math.max(PACE.min, median));
});

/**
 * Seconds of a routine: general warmup and all planned sets. The rest after an exercise's last set covers
 * changing stations.
 * @param {Plan} plan @param {string} routineId @param {number} [pace] see paceOf @returns {number}
 */
export function routineSeconds(plan, routineId, pace = 1) {
  const routine = plan.routines.find((r) => r.id === routineId);
  let seconds = GENERAL_WARMUP_SECONDS;
  let walking = 0;
  for (const slot of routine.blocks.flatMap((b) => b.slots)) {
    const exercise = findExercise(plan, slot.exerciseId);
    const time = slotSeconds(exercise, plannedCount(exercise, slot.setCount));
    if (isCardio(exercise)) walking += time;
    else seconds += time;
  }
  return seconds * pace + walking;
}

/** Seconds of a training as the app shows them beforehand: minutes, rounded to 5. @param {number} seconds */
export const roundedMinutes = (seconds) => Math.max(5, Math.round(seconds / 300) * 5);

/**
 * Rough duration of a routine in minutes, rounded to 5.
 * @param {Plan} plan @param {string} routineId @param {number} [pace]
 */
export const estimateMinutes = (plan, routineId, pace = 1) => roundedMinutes(routineSeconds(plan, routineId, pace));

/**
 * Seconds of the open sets of an entry. Warmups left out count only while a work set is open.
 * @param {Entry} entry @param {number} [pace] @returns {number}
 */
export function entrySeconds(entry, pace = 1) {
  if (!entry.sets.some((s) => s.type === 'work' && !s.done)) return 0;
  const open = entry.sets.reduce((sum, s) => sum + (s.done ? 0 : setSeconds(entry, s.type, s.value)), 0);
  return isCardio(entry) ? open : open * pace;
}

/**
 * Seconds a running workout still takes; 0 once every work set is done. At a tick this is all open sets,
 * and before the first one the general warmup too. `since`, the seconds since that tick (or the start),
 * come off, but no more than the set at `next` takes (and the warmup): whoever needs longer is not ahead.
 * @param {Session} session @param {number} [since]
 * @param {{ b: number, s: number, i: number } | null} [next] @param {number} [pace] @returns {number}
 */
export function workoutSecondsLeft(session, since = 0, next = null, pace = 1) {
  const entries = entriesOf(session);
  const open = entries.reduce((sum, entry) => sum + entrySeconds(entry, pace), 0);
  if (!open) return 0;
  const warmup = entries.some((e) => e.sets.some((s) => s.done)) ? 0 : GENERAL_WARMUP_SECONDS;
  const entry = next && session.blocks[next.b].slots[next.s].entry;
  const cost = entry ? setSeconds(entry, entry.sets[next.i].type, entry.sets[next.i].value)
    * (isCardio(entry) ? 1 : pace) : 0;
  return Math.max(0, open + warmup * pace - Math.min(Math.max(0, since), warmup * pace + cost));
}

/** Seconds still to go as the header of a workout shows them, in minutes. @param {number} seconds */
export const shownMinutes = (seconds) => Math.max(1, Math.ceil(seconds / 60));

// So long after the last tick, finishing was probably forgotten.
const FORGOTTEN_MS = 20 * 60000;

/**
 * Whether to ask when a workout was done, because its last tick is long ago: the end and the minutes up to
 * that tick and up to now, else null. Also null without a tick, or if the clock was changed (a tick before
 * the start or in the future).
 * @param {string} startedAt @param {string | undefined} tickedAt @param {number} nowMs
 * @returns {{ lastSet: { endedAt: string, minutes: number }, now: { endedAt: string, minutes: number } } | null}
 */
export function forgottenFinish(startedAt, tickedAt, nowMs) {
  const start = Date.parse(startedAt);
  const ticked = Date.parse(tickedAt ?? '');
  if (!(ticked >= start && nowMs - ticked > FORGOTTEN_MS)) return null;
  const until = (ms) => {
    const end = Math.max(ms, start + 60000); // a training takes a minute at least
    return { endedAt: new Date(end).toISOString(), minutes: Math.round((end - start) / 60000) };
  };
  return { lastSet: until(ticked), now: until(nowMs) };
}

/** „58 Min.“, from an hour on „3 Std. 12 Min.“. @param {number} minutes whole */
export function formatDuration(minutes) {
  const rest = minutes % 60;
  return [minutes >= 60 && `${(minutes - rest) / 60}\u00a0Std.`, (rest > 0 || minutes < 60) && `${rest}\u00a0Min.`]
    .filter(Boolean).join(' ');
}

/**
 * Copy of the session with endedAt set and everything not done removed.
 * @param {Session} session @param {string} nowISO @returns {Session}
 */
export function finishSession(session, nowISO) {
  const copy = dropOwnMarks(structuredClone(session));
  copy.endedAt = nowISO;
  copy.blocks = copy.blocks
    .map((block) => ({
      ...block,
      slots: block.slots.filter((slot) => {
        slot.entry.sets = slot.entry.sets.filter((s) => s.done);
        return slot.entry.sets.length > 0;
      }),
    }))
    .filter((block) => block.slots.length > 0);
  return copy;
}

/**
 * Number of workouts finished since the last backup if it is time to remind of one, else 0.
 * @param {Session[]} sessions
 * @param {string | null} lastBackup
 * @param {string | null} snoozedUntil
 * @param {number} nowMs
 * @param {string[]} [missed] ids of trainings that the last backup lacks although they ended before it
 * @returns {number}
 */
export function backupDue(sessions, lastBackup, snoozedUntil, nowMs, missed = []) {
  if (snoozedUntil && nowMs < time(snoozedUntil)) return 0;
  const last = lastBackup ? time(lastBackup) : null;
  const count = sessions.filter((s) => last === null || missed.includes(s.id)
    || time(s.endedAt ?? s.startedAt) > last).length;
  const due = last === null ? count >= 3 : count >= 5 || (count > 0 && nowMs - last >= 30 * DAY);
  return due ? count : 0;
}

/** @param {Session} session */
export function countDoneSets(session) {
  const work = entriesOf(session).flatMap((e) => e.sets).filter((s) => s.type === 'work');
  return { done: work.filter((s) => s.done).length, total: work.length };
}

// The done work sets that can have a RIR, in the order of the workout: block by block, a superset round by round.
function doneWork({ blocks }) {
  return blocks.flatMap(({ slots }) => {
    const lists = slots.map(({ entry }) => (isCardio(entry) ? [] : entry.sets.filter((s) => s.type === 'work')));
    const rounds = Math.max(...lists.map((list) => list.length));
    return Array.from({ length: rounds }, (_, i) => lists.map((list) => list[i])).flat();
  }).filter((s) => s?.done);
}

/**
 * Whether the running workout asks for the RIR when `set` is ticked off: once it has (`askRir`), or else if
 * the first two other done work sets have one.
 * @param {Active} active @param {WorkoutSet} set
 */
export function asksRir(active, set) {
  if (active.askRir) return true;
  const others = doneWork(active.session).filter((s) => s !== set).slice(0, 2);
  return others.length === 2 && others.every((s) => s.rir !== null);
}

/** The part of a rest of `total` ms that is left, from 1 to 0; 0 without a known total. */
export const restShare = (endsAt, total, now) => (total > 0 ? Math.min(1, Math.max(0, (endsAt - now) / total)) : 0);

export function remainingSeconds(endAtMs, nowMs) {
  return Math.max(0, Math.ceil((endAtMs - nowMs) / 1000));
}

export function parseNumber(str) {
  if (typeof str !== 'string') return null;
  const text = str.trim();
  if (!/^(\d+([.,]\d+)?|[.,]\d+)$/.test(text)) return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/**
 * A number typed into a field with limits.
 * @returns {{ value: number } | { error: string }}
 */
export function readNumber(text, { min, max, whole = true }) {
  const value = parseNumber(text);
  if (value !== null && value >= min && value <= max && (!whole || Number.isInteger(value))) return { value };
  return { error: `Bitte eine ${whole ? 'ganze ' : ''}Zahl von ${formatNumber(min)} bis ${formatNumber(max)} eingeben.` };
}

/** Bodyweight field: null when left empty, undefined when it cannot be right. */
export function parseBodyweight(text) {
  if (text.trim() === '') return null;
  const n = parseNumber(text);
  return n !== null && n >= 30 && n <= 300 ? n : undefined;
}

/**
 * Reads the minutes a training took: a whole number from 1 to 1440 (a day), else undefined.
 * @param {string} text
 * @returns {number | undefined}
 */
export function parseDuration(text) {
  const n = /^\d+$/.test(text.trim()) ? Number(text) : 0;
  return n >= 1 && n <= 1440 ? n : undefined;
}

// Created once: toLocaleString with options builds a new formatter per call, which dominated long lists.
const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2, useGrouping: false });
export const formatNumber = (n) => numberFormat.format(n);

export function formatWeight(loadType, weight) {
  if (!weight) return '-';
  if (loadType === 'external') return `${formatNumber(weight)} kg`;
  return loadType === 'assisted' ? `\u2212${formatNumber(weight)} kg` : `KG + ${formatNumber(weight)} kg`;
}

/**
 * @param {{ loadType: LoadType, metric: Metric }} exercise
 * @param {{ weight: number, value: number, rir?: number | null }} set
 * @returns {string}
 */
export function formatSet({ loadType, metric }, set) {
  if (isCardio({ metric })) {
    return `${formatNumber(set.value)} Min.${set.weight ? ` · Stufe ${formatNumber(set.weight)}` : ''}`;
  }
  const value = `${formatNumber(set.value)}${metric === 'seconds' ? ' s' : ''}`;
  const rir = set.rir == null ? '' : ` @ ${set.rir === 2 ? '2+' : set.rir} RIR`;
  return `${formatWeight(loadType, set.weight)} × ${value}${rir}`;
}

export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  return h ? `${h}:${two(m)}:${two(total % 60)}` : `${m}:${two(total % 60)}`;
}

// ---------- Choosing an exercise ----------

const UMLAUTS = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
/** Lower case with umlauts written out and accents dropped. */
export const foldText = (text) => text.normalize('NFC').toLowerCase().replace(/[äöüß]/g, (c) => UMLAUTS[c])
  .normalize('NFKD').replace(/\p{M}/gu, '');

/** Equal for names that differ only in case, spacing or Unicode form. */
export const nameKey = (name) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The library items whose name holds every word of `query`, in any order. Of several with the same name
 * only the first counts, and it is left out if its id is in `exclude`.
 * @param {LibraryItem[]} items @param {string} query @param {string[]} [exclude] @returns {LibraryItem[]}
 */
export function searchExercises(items, query, exclude = []) {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  const seen = new Set();
  return items.filter(({ exercise }) => {
    const key = nameKey(exercise.name);
    if (seen.has(key)) return false;
    seen.add(key);
    const name = foldText(exercise.name);
    return !exclude.includes(exercise.id) && words.every((word) => name.includes(word));
  });
}

// ---------- Changing a running workout ----------

/**
 * Appends a block with this exercise to the session.
 * @param {Session} session @param {Exercise} exercise @param {Session[]} sessions
 */
export function appendExercise(session, exercise, sessions) {
  const entry = createEntry(exercise, null, sessions, { bodyweight: session.bodyweight, now: session.startedAt });
  session.blocks.push({ slots: [{ options: [exercise.id], setCount: null, entry }] });
}

/**
 * Removes the slot, and its block if that is empty then.
 * @param {Session} session @param {SessionSlot} slot
 */
export function removeWorkoutSlot(session, slot) {
  for (const block of session.blocks) block.slots = block.slots.filter((s) => s !== slot);
  session.blocks = session.blocks.filter((b) => b.slots.length);
}

/**
 * Whether something was entered that differs from a `fresh` entry of the same exercise.
 * @param {Entry} entry @param {Entry} fresh @returns {boolean}
 */
export const isTouched = (entry, fresh) => entry.note !== fresh.note || entry.sets.length !== fresh.sets.length
  || entry.sets.some((s, i) => s.rir !== null || s.weight !== fresh.sets[i].weight || s.value !== fresh.sets[i].value);

export const MAX_WARMUPS = LIMITS.warmup;

/**
 * Adds a warm-up set (direction 1) or drops the last open one (-1), as long as no work set is done, and
 * returns whether it did. Done sets and sets changed by hand keep their values; the others follow the
 * suggestion for the new number.
 * @param {Entry} entry
 * @param {number} direction
 * @param {Exercise} exercise
 * @param {Session[]} sessions
 * @param {number | null} bodyweight
 * @returns {boolean}
 */
export function changeWarmup(entry, direction, exercise, sessions, bodyweight) {
  const work = entry.sets.filter((s) => s.type === 'work');
  const warmups = entry.sets.filter((s) => s.type === 'warmup');
  const dropped = direction < 0 ? warmups.findLast((s) => !s.done) : null;
  if (isCardio(entry) || !work.length || work.some((s) => s.done) || (direction < 0 ? !dropped : warmups.length >= MAX_WARMUPS)) return false;
  const next = warmupFor(exercise, warmups.length + direction, work[0].weight, sessions, bodyweight);
  const kept = warmups.filter((s) => s !== dropped);
  if (direction > 0) {
    const last = next.at(-1);
    kept.push({ type: 'warmup', ...last, rir: null, done: false, action: null, suggestion: last, previous: null });
  }
  kept.forEach((set, i) => {
    if (set.done) return;
    const untouched = set.suggestion && set.weight === set.suggestion.weight && set.value === set.suggestion.value;
    if (untouched) Object.assign(set, next[i]);
    set.suggestion = next[i];
  });
  entry.sets = [...kept, ...work];
  return true;
}

/**
 * Recomputes the suggestions of the open sets after the exercise has changed; entered values stay. Returns
 * what puts the former suggestions back.
 * @param {Entry[]} entries of this exercise
 * @param {Exercise} exercise
 * @param {Session[]} sessions the finished ones
 * @param {Session} session the running one
 * @returns {() => void}
 */
export function resuggest(entries, exercise, sessions, session) {
  const sets = entries.flatMap((entry) => entry.sets);
  const before = sets.map(({ action, suggestion }) => ({ action, suggestion }));
  for (const entry of entries) updateSuggestions(entry, exercise, sessions, session);
  return () => sets.forEach((set, i) => Object.assign(set, before[i]));
}
