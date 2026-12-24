// Pure training logic: no DOM, storage, clock or randomness.
import { LIMITS, two } from './formats.js';
import { DAY, entriesOf, perSessions } from './sessions.js';
import { bodyweightShare, effectiveLoad } from './stats.js';

/** @typedef {import('./types.js').Action} Action */
/** @typedef {import('./types.js').Entry} Entry */
/** @typedef {import('./types.js').Exercise} Exercise */
/** @typedef {import('./types.js').HistoryEntry} HistoryEntry */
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

/**
 * Next weight step; direction +1 = harder, -1 = easier. Returns `weight` if there is no further step.
 * @param {Exercise} exercise @param {number} weight @param {number} direction @returns {number}
 */
export function nextWeight(exercise, weight, direction) {
  // For assisted exercises the weight is assistance, so harder means less.
  const up = (exercise.loadType === 'assisted' ? -direction : direction) > 0;
  const list = exercise.weights;
  if (list?.length) {
    const found = up ? list.find((w) => w > weight) : list.findLast((w) => w < weight);
    return found ?? weight;
  }
  const step = exercise.weightStep;
  if (!step) return weight;
  return Math.max(0, round3(weight + (up ? step : -step)));
}

// Newest first. Cached, as most functions here need it once per exercise.
const sortedByStart = perSessions((sessions) =>
  [...sessions].sort((a, b) => time(b.startedAt) - time(a.startedAt) || String(b.id).localeCompare(String(a.id))));

/**
 * Done work sets of one exercise, newest session first.
 * @param {Session[]} sessions @param {string} exerciseId @returns {HistoryEntry[]}
 */
export function getHistory(sessions, exerciseId) {
  const history = [];
  for (const session of sortedByStart(sessions)) {
    // If an exercise occurs twice in a session, the later occurrence counts as newer.
    for (const entry of entriesOf(session).reverse()) {
      if (entry.exerciseId !== exerciseId) continue;
      const sets = entry.sets
        .filter((s) => s.type === 'work' && s.done)
        .map(({ weight, value, rir }) => ({ weight, value, rir }));
      if (sets.length) {
        history.push({ sessionId: session.id, startedAt: session.startedAt, plannedSets: entry.plannedSets, sets });
      }
    }
  }
  return history;
}

const plannedCount = (exercise, setCount) => Math.min(setCount ?? exercise.sets.length, exercise.sets.length);

/** Verdict for one previous set, judged against the rep (or second) range. */
function judge(exercise, p) {
  const [lo, hi] = exercise.range;
  const [big, small] = exercise.metric === 'seconds' ? [10, 5] : [2, 1];
  if (p.value >= hi) return { kind: 'top' };
  if (p.value < lo) return { kind: 'below' };
  return p.rir === 2
    ? { kind: 'in', value: Math.min(p.value + big, hi), action: 'more-reps' }
    : { kind: 'in', value: Math.min(p.value + small, hi), action: 'plus-one' };
}

/** Moves one step; if no step exists, returns the fallback value and action instead. */
function step(exercise, weight, direction, moved, stuck) {
  const next = nextWeight(exercise, weight, direction);
  return next === weight ? { weight, ...stuck } : { weight: next, ...moved };
}

const increase = (exercise, weight) => step(exercise, weight, 1,
  { value: exercise.range[0], action: 'increase' }, { value: exercise.range[1], action: 'hold' });

const decrease = (exercise, weight) => step(exercise, weight, -1,
  { value: exercise.range[0], action: 'decrease' }, { value: exercise.range[0], action: 'repeat' });

function dynamicSet(exercise, history, i) {
  const having = history.filter((h) => h.sets[i]);
  const p = having.length ? having[0].sets[i] : history[0].sets.at(-1);
  const verdict = judge(exercise, p);
  if (verdict.kind === 'top') return increase(exercise, p.weight);
  if (verdict.kind === 'below') {
    const older = having[1]?.sets[i];
    if (older && older.value < exercise.range[0] && older.weight === p.weight) return decrease(exercise, p.weight);
    return { weight: p.weight, value: exercise.range[0], action: 'repeat' };
  }
  return { weight: p.weight, value: verdict.value, action: verdict.action };
}

function classicSets(exercise, history, count) {
  const [lo, hi] = exercise.range;
  const [newest, older] = history;
  const easiest = exercise.loadType === 'assisted' ? Math.max : Math.min;
  const base = (entry) => easiest(...entry.sets.map((s) => s.weight));
  const weight = base(newest);
  const all = (suggestion) => Array.from({ length: count }, () => ({ ...suggestion }));

  if (newest.sets.length >= newest.plannedSets && newest.sets.every((s) => s.value >= hi)) {
    return all(increase(exercise, weight));
  }
  const failed = (entry) => entry.sets.some((s) => s.value < lo);
  if (older && failed(newest) && failed(older) && base(older) === weight) {
    return all(decrease(exercise, weight));
  }
  return Array.from({ length: count }, (_, i) => {
    const verdict = judge(exercise, newest.sets[i] ?? newest.sets.at(-1));
    if (verdict.kind === 'top') return { weight, value: hi, action: 'hold' };
    if (verdict.kind === 'below') return { weight, value: lo, action: 'repeat' };
    return { weight, value: verdict.value, action: verdict.action };
  });
}

/**
 * One suggestion {weight, value, action, previous} per planned work set. `history` comes from getHistory.
 * @param {Exercise} exercise @param {HistoryEntry[]} history @param {number | null} [setCount]
 */
export function suggestSets(exercise, history, setCount) {
  const count = plannedCount(exercise, setCount);
  if (!history.length) {
    return Array.from({ length: count }, () =>
      ({ weight: exercise.startWeight, value: exercise.range[0], action: 'start', previous: null }));
  }
  const suggestions = exercise.progression === 'dynamic'
    ? Array.from({ length: count }, (_, i) => dynamicSet(exercise, history, i))
    : classicSets(exercise, history, count);
  return suggestions.map((s, i) => ({ ...s, previous: history[0].sets[i] ? { ...history[0].sets[i] } : null }));
}

/**
 * Fixed target RIR of set i: 0 in the last work set, 0–1 before it, none for warmups.
 * @param {Entry} entry @param {number} i @returns {string | null}
 */
export function targetRir(entry, i) {
  if (entry.sets[i].type !== 'work') return null;
  return entry.sets.findLastIndex((s) => s.type === 'work') === i ? '0' : '0–1';
}

// Warm-up sets as [share of the working load, repetitions].
/** @type {Record<number, number[][]>} */
const WARMUPS = {
  1: [[0.6, 5]],
  2: [[0.5, 5], [0.75, 3]],
  3: [[0.4, 8], [0.6, 5], [0.8, 3]],
};
const ASSUMED_BODYWEIGHT = 75; // only the suggestion depends on it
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
 * @param {number | null} [bodyweight]
 * @returns {Entry}
 */
export function createEntry(exercise, setCount, sessions, bodyweight = null) {
  const count = plannedCount(exercise, setCount);
  const history = getHistory(sessions, exercise.id);
  /** @type {WorkoutSet[]} */
  const work = suggestSets(exercise, history, setCount).map((s, i) => {
    const suggestion = { weight: s.weight, value: s.value };
    // Sets start with what was done last time; the suggestion is only offered.
    const { weight, value } = history.find((e) => e.sets[i])?.sets[i] ?? history[0]?.sets.at(-1) ?? suggestion;
    return {
      type: 'work', weight, value, rir: null, done: false,
      action: s.action, suggestion, previous: s.previous,
    };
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
 * @param {{ id: string, now: string, bodyweight?: number | null }} start
 * @returns {Session}
 */
export function createSession(plan, routineId, sessions, { id, now, bodyweight }) {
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
    blocks: routine.blocks.map((block) => ({
      slots: block.slots.map((slot) => ({
        options: [slot.exerciseId, ...slot.alternatives],
        setCount: slot.setCount,
        entry: createEntry(findExercise(plan, slot.exerciseId), slot.setCount, sessions, bodyweight),
      })),
    })),
  };
}

/**
 * Names of the routine's primary exercises for which a weight increase is due.
 * @param {Plan} plan @param {string} routineId @param {Session[]} sessions @returns {string[]}
 */
export function readyToIncrease(plan, routineId, sessions) {
  const routine = plan.routines.find((r) => r.id === routineId);
  const names = new Set();
  for (const slot of routine?.blocks.flatMap((b) => b.slots) ?? []) {
    const exercise = findExercise(plan, slot.exerciseId);
    const suggestions = suggestSets(exercise, getHistory(sessions, exercise.id), slot.setCount);
    if (suggestions.some((s) => s.action === 'increase')) names.add(exercise.name);
  }
  return [...names];
}

/**
 * Rough duration of a routine in minutes, rounded to 5. Assumes 3 min of general warmup, 1 min per
 * warmup set and 45 s per work set. The rest after an exercise's last set covers changing stations.
 * @param {Plan} plan @param {string} routineId @returns {number}
 */
export function estimateMinutes(plan, routineId) {
  const routine = plan.routines.find((r) => r.id === routineId);
  let seconds = 180;
  for (const slot of routine.blocks.flatMap((b) => b.slots)) {
    const exercise = findExercise(plan, slot.exerciseId);
    const setSeconds = exercise.metric === 'seconds' ? exercise.range[1] : 45;
    seconds += exercise.warmup.length * 60 + plannedCount(exercise, slot.setCount) * (setSeconds + exercise.restSeconds);
  }
  return Math.max(5, Math.round(seconds / 300) * 5);
}

/**
 * Copy of the session with endedAt set and everything not done removed.
 * @param {Session} session @param {string} nowISO @returns {Session}
 */
export function finishSession(session, nowISO) {
  const copy = structuredClone(session);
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

/** @param {Session[]} sessions @returns {number | null} */
export function lastBodyweight(sessions) {
  return sortedByStart(sessions).find((s) => s.bodyweight != null)?.bodyweight ?? null;
}

/**
 * Number of workouts finished since the last backup if it is time to remind of one, else 0.
 * @param {Session[]} sessions
 * @param {string | null} lastBackup
 * @param {string | null} snoozedUntil
 * @param {number} nowMs
 * @returns {number}
 */
export function backupDue(sessions, lastBackup, snoozedUntil, nowMs) {
  if (snoozedUntil && nowMs < time(snoozedUntil)) return 0;
  const last = lastBackup ? time(lastBackup) : null;
  const count = sessions.filter((s) => last === null || time(s.endedAt ?? s.startedAt) > last).length;
  const due = last === null ? count >= 3 : count >= 5 || (count > 0 && nowMs - last >= 30 * DAY);
  return due ? count : 0;
}

/** @param {Session} session */
export function countDoneSets(session) {
  const work = entriesOf(session).flatMap((e) => e.sets).filter((s) => s.type === 'work');
  return { done: work.filter((s) => s.done).length, total: work.length };
}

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

/** Bodyweight field: null when left empty, undefined when it cannot be right. */
export function parseBodyweight(text) {
  if (text.trim() === '') return null;
  const n = parseNumber(text);
  return n !== null && n >= 30 && n <= 300 ? n : undefined;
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
  const entry = createEntry(exercise, null, sessions, session.bodyweight);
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
  if (!work.length || work.some((s) => s.done) || (direction < 0 ? !dropped : warmups.length >= MAX_WARMUPS)) return false;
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
