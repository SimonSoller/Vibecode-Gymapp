// Which weight and repetitions to suggest: the rules of plan.md, section 4. Pure, like logic.js.
import { DAY, entriesOf, isCardio, lastBodyweight, sortedByStart } from './sessions.js';
import { bodyweightShare, effectiveLoad } from './stats.js';

/** @typedef {import('./types.js').Action} Action */
/** @typedef {import('./types.js').DoneValues} DoneValues */
/** @typedef {import('./types.js').Entry} Entry */
/** @typedef {import('./types.js').Exercise} Exercise */
/** @typedef {import('./types.js').HistoryEntry} HistoryEntry */
/** @typedef {import('./types.js').Session} Session */
/** @typedef {{ weight: number, value: number, action: Action }} Suggestion */

export const ASSUMED_BODYWEIGHT = 75; // only suggestions depend on it

const MAX_STEPS = 3; // weight steps up or down at once
const REPS_BEYOND = 5; // repetitions beyond the range before a step too heavy for it is taken anyway
const REPS_COUNTED = 20; // Epley says little about longer sets; a high range raises this limit
const BREAK_DAYS = 28; // longer without the exercise: repeat first
const LONG_BREAK_DAYS = 56; // from here on: start lighter
const LONG_BREAK_LOAD = 0.9;
const FORM_TOLERANCE = 0.05; // today counts as better or worse than last time beyond this
const FORM_MIN = 0.7; // one odd set must not turn the later suggestions upside down
const FORM_MAX = 1.3;
const EPS = 1e-6;

const round3 = (n) => Math.round(n * 1000) / 1000;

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

/**
 * Fixed target RIR of set i: 0 in the last work set, 0–1 before it, none for warmups.
 * @param {Entry} entry @param {number} i @returns {string | null}
 */
export function targetRir(entry, i) {
  if (isCardio(entry) || entry.sets[i].type !== 'work') return null;
  return entry.sets.findLastIndex((s) => s.type === 'work') === i ? '0' : '0–1';
}

/** @param {Exercise} exercise @param {number | null} [setCount] */
export const plannedCount = (exercise, setCount) => Math.min(setCount ?? exercise.sets.length, exercise.sets.length);

// Set i of the last time, else of the latest time that had it, else the last set done.
const lastOf = (history, i) => history.find((h) => h.sets[i])?.sets[i] ?? history[0].sets.at(-1);

// Sets are compared by the load really moved, so that bodyweight and assisted exercises work like others.
function measure(exercise, bodyweight) {
  const share = bodyweightShare(exercise.name);
  const body = bodyweight > 0 ? bodyweight : ASSUMED_BODYWEIGHT;
  const counted = Math.max(REPS_COUNTED, exercise.range[1] + REPS_BEYOND);
  const load = (weight) => effectiveLoad(exercise.loadType, weight, body, share);
  return {
    load,
    // The load for a single repetition after Epley, counting the repetitions left in reserve.
    strength: (set) => load(set.weight) * (1 + Math.min(set.value + (set.rir ?? 0), counted) / 30),
    // Repetitions to failure that such a strength allows with another weight.
    repsAt(strength, weight) {
      const moved = load(weight);
      return moved > 0 ? Math.floor(30 * (strength / moved - 1) + EPS) : Infinity;
    },
    heavier: (weight) => nextWeight(exercise, weight, 1),
    // Returns `weight` if there is no step; an external weight never goes down to nothing.
    lighter(weight) {
      const next = nextWeight(exercise, weight, -1);
      return exercise.loadType === 'external' && next <= 0 ? weight : next;
    },
  };
}

// Fewest repetitions that still count as enough after a raise: a narrow range gets some tolerance.
const fewestAfterRaise = ([lo, hi]) => Math.min(lo, hi - 3);
const withinRange = ([lo, hi], reps) => Math.max(lo, Math.min(hi, reps));

// What a set adds to last time at the same weight: more if two or more repetitions were left.
function gain(exercise, set) {
  const [much, little] = exercise.metric === 'seconds' ? [10, 5] : [2, 1];
  return set.rir === 2 ? much : little;
}

/**
 * The step up from a set at the top of the range, or null if the next weight is still too heavy. Takes
 * several steps while the set would stay above the range.
 * @returns {Suggestion | null}
 */
function raise(exercise, m, last) {
  const [lo, hi] = exercise.range;
  // Seconds cannot be converted to another weight: one step, from the bottom again.
  if (exercise.metric === 'seconds') {
    const weight = m.heavier(last.weight);
    return weight === last.weight ? null : { weight, value: lo, action: 'increase' };
  }
  const strength = m.strength(last);
  const fewest = fewestAfterRaise(exercise.range);
  let best = null;
  let { weight } = last;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const next = m.heavier(weight);
    if (next === weight) break;
    const reps = m.repsAt(strength, next);
    // Too heavy for the range. Far beyond the range the first step is taken all the same.
    if (reps < fewest && (best || last.value < hi + REPS_BEYOND)) break;
    weight = next;
    // The target is what is realistic at the new weight.
    const value = reps < fewest ? Math.max(1, reps) : withinRange(exercise.range, reps);
    best = { weight, value, action: 'increase' };
    if (reps <= hi) break;
  }
  return best;
}

/** One step beyond what this set did last time, on its own. @returns {Suggestion} */
function progress(exercise, m, last) {
  const [lo, hi] = exercise.range;
  const { weight } = last;
  const more = last.value + gain(exercise, last);
  if (last.value >= hi) {
    if (m.heavier(weight) === weight) return { weight, value: Math.max(hi, last.value), action: 'hold' };
    return raise(exercise, m, last) ?? { weight, value: more, action: 'reps-first' };
  }
  // Below the range the next goal is its lower end, inside it the upper end.
  return { weight, value: Math.min(last.value < lo ? lo : hi, more), action: last.rir === 2 ? 'more-reps' : 'plus-one' };
}

/**
 * The sets of a classic exercise move to a heavier weight together, led by the first, if all can follow.
 * Otherwise only a set above the range goes up alone, or a lighter back set catching up with the first;
 * the others wait for them.
 */
function together(exercise, m, previous, each) {
  const [lo, hi] = exercise.range;
  const [first] = each;
  if (first.action === 'increase') {
    const { weight } = first;
    const others = previous.slice(1);
    if (exercise.metric === 'seconds') {
      if (others.every((p) => p.value >= hi)) return [first, ...others.map(() => ({ weight, value: lo, action: 'increase' }))];
    } else {
      const reps = others.map((p) => m.repsAt(m.strength(p), weight));
      if (reps.every((r) => r >= fewestAfterRaise(exercise.range))) {
        return [first, ...reps.map((r) => ({ weight, value: withinRange(exercise.range, r), action: 'increase' }))];
      }
    }
  }
  return each.map((s, i) => {
    const last = previous[i];
    const catchesUp = i > 0 && m.load(s.weight) <= m.load(previous[0].weight);
    if (s.action !== 'increase' || last.value > hi || catchesUp) return s;
    return { weight: last.weight, value: Math.max(hi, last.value), action: 'hold' };
  });
}

/**
 * Lighter weight if the first work set was below the range twice in a row with the same weight, else null.
 * Back sets may stay below the range, so they do not count.
 * @returns {Suggestion[] | null}
 */
function afterFailures(exercise, m, history, previous) {
  const [lo, hi] = exercise.range;
  const [first, before] = [history[0].sets[0], history[1]?.sets[0]];
  if (!before || first.value >= lo || before.value >= lo || first.weight !== before.weight) return null;
  const seconds = exercise.metric === 'seconds';
  const strength = m.strength(first);
  let { weight } = first;
  // Far enough to reach the range again.
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const next = m.lighter(weight);
    if (next === weight) break;
    weight = next;
    if (seconds || m.repsAt(strength, weight) >= lo) break;
  }
  if (weight === first.weight) return null;
  return previous.map((p) => {
    // A set that was as light already goes on as usual.
    if (m.load(p.weight) <= m.load(weight)) return progress(exercise, m, p);
    const value = seconds ? lo : Math.max(1, Math.min(hi, m.repsAt(m.strength(p), weight)));
    return { weight, value, action: 'decrease' };
  });
}

/** About 10 % less load, with repetitions to match the lost strength. @returns {Suggestion} */
function afterLongBreak(exercise, m, last) {
  const action = 'after-long-break';
  if (exercise.metric === 'seconds') {
    return { weight: last.weight, value: Math.max(5, Math.round((last.value * LONG_BREAK_LOAD) / 5) * 5), action };
  }
  const goal = m.load(last.weight) * LONG_BREAK_LOAD;
  const off = (weight) => Math.abs(m.load(weight) - goal);
  let { weight } = last;
  // The step closest to the goal; the limit only guards against absurdly fine steps.
  for (let step = 0; step < 20; step += 1) {
    const next = m.lighter(weight);
    if (next === weight || off(next) >= off(weight)) break;
    weight = next;
  }
  const possible = m.repsAt(m.strength(last) * LONG_BREAK_LOAD, weight);
  return { weight, value: Math.max(1, Math.min(last.value, possible)), action };
}

/**
 * One suggestion {weight, value, action, previous} per planned work set, none for a walk. `history` comes
 * from getHistory;
 * `now` is the start of the workout, which tells how long the exercise has not been done.
 * @param {Exercise} exercise
 * @param {HistoryEntry[]} history
 * @param {{ setCount?: number | null, bodyweight?: number | null, now?: string }} [options]
 * @returns {(Suggestion & { previous: DoneValues | null })[]}
 */
export function suggestSets(exercise, history, { setCount = null, bodyweight = null, now } = {}) {
  if (isCardio(exercise)) return [];
  const count = plannedCount(exercise, setCount);
  if (!history.length) {
    return Array.from({ length: count }, () =>
      ({ weight: exercise.startWeight, value: exercise.range[0], action: 'start', previous: null }));
  }
  const m = measure(exercise, bodyweight);
  const previous = Array.from({ length: count }, (_, i) => lastOf(history, i));
  const days = (Date.parse(now) - Date.parse(history[0].startedAt)) / DAY;
  const suggest = () => {
    if (days >= LONG_BREAK_DAYS) return previous.map((p) => afterLongBreak(exercise, m, p));
    if (days > BREAK_DAYS) return previous.map(({ weight, value }) => ({ weight, value, action: 'after-break' }));
    const lighter = afterFailures(exercise, m, history, previous);
    if (lighter) return lighter;
    const each = previous.map((p) => progress(exercise, m, p));
    return exercise.progression === 'dynamic' ? each : together(exercise, m, previous, each);
  };
  return suggest().map((s, i) => ({ ...s, previous: history[0].sets[i] ? { ...history[0].sets[i] } : null }));
}

/**
 * Fits the suggestions after the last done work set to how strong that set shows today to be. Only if
 * there is no history, or today differs clearly from last time; only for repetitions.
 * @param {Exercise} exercise
 * @param {HistoryEntry[]} history
 * @param {{ weight: number, value: number, rir: number | null, done: boolean }[]} sets today's work sets
 * @param {Suggestion[]} base from suggestSets
 * @param {{ bodyweight?: number | null }} [options]
 * @returns {Suggestion[]} `base`, or a copy with some entries replaced
 */
export function adaptSets(exercise, history, sets, base, { bodyweight = null } = {}) {
  const j = sets.findLastIndex((s) => s.done && s.value > 0);
  if (j < 0 || exercise.metric !== 'reps') return base;
  const m = measure(exercise, bodyweight);
  const today = m.strength(sets[j]);
  if (!(today > 0)) return base;
  // A set without any load last time says nothing: as if there was none.
  const lastStrength = (i) => (history.length ? m.strength(lastOf(history, i)) : 0);
  // How today compares with the same set last time; null the first time.
  const form = lastStrength(j) > 0 ? today / lastStrength(j) : null;
  // Negated, so that NaN counts as no difference; EPS, as 42 to 40 kg is 5 %, not more.
  if (form !== null && !(Math.abs(form - 1) > FORM_TOLERANCE + EPS)) return base;

  const [lo, hi] = exercise.range;
  let lastWeight = null; // of the set before, so that a lighter weight is kept
  return base.map((b, i) => {
    if (i <= j) return b;
    // The first time today's set is all there is to go by. Later each set keeps its own fatigue.
    const before = form === null ? 0 : lastStrength(i);
    const strength = before > 0 ? before * Math.min(FORM_MAX, Math.max(FORM_MIN, form)) : today;
    let weight = before > 0 ? b.weight : sets[j].weight;
    // A lighter weight is kept, unless this set was to be heavier than the one before: rising sets stay so.
    if (lastWeight !== null && m.load(lastWeight) < m.load(weight) && m.load(b.weight) <= m.load(base[i - 1].weight)) {
      weight = lastWeight;
    }
    let reps = m.repsAt(strength, weight);
    // Heavier while the set would end above the range.
    for (let step = 0; step < 10 && reps > hi; step += 1) {
      const next = m.heavier(weight);
      const then = m.repsAt(strength, next);
      if (next === weight || then < fewestAfterRaise(exercise.range)) break;
      weight = next;
      reps = then;
    }
    // Lighter only if clearly short of the goal, then until it is reached.
    const least = before > 0 ? Math.min(lo, b.value) : lo;
    if (reps < least - 2) {
      for (let step = 0; step < 10 && reps < least; step += 1) {
        const next = m.lighter(weight);
        if (next === weight) break;
        weight = next;
        reps = m.repsAt(strength, weight);
      }
    }
    lastWeight = weight;
    const value = Math.max(1, Math.min(hi, reps));
    return weight === b.weight && value === b.value ? b : { weight, value, action: 'adapted' };
  });
}

/**
 * Recomputes the suggestions of the open work sets of a running workout from the sets done so far. Only
 * suggestions change, never what is entered; sets added by hand stay without one.
 * @param {Entry} entry
 * @param {Exercise | null} exercise
 * @param {Session[]} sessions the finished ones
 * @param {Session} session the running one
 */
export function updateSuggestions(entry, exercise, sessions, session) {
  if (!exercise) return;
  const history = getHistory(sessions, entry.exerciseId);
  const bodyweight = session.bodyweight ?? lastBodyweight(sessions);
  const base = suggestSets(exercise, history, { setCount: entry.plannedSets, bodyweight, now: session.startedAt });
  const work = entry.sets.filter((s) => s.type === 'work');
  const next = adaptSets(exercise, history, work, base, { bodyweight });
  work.forEach((set, i) => {
    if (set.done || !set.suggestion || !next[i]) return;
    const { weight, value, action } = next[i];
    Object.assign(set, { action, suggestion: { weight, value } });
  });
}
