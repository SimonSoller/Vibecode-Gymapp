// "Less time today": how many work sets each exercise gets within a time budget, before a workout (a routine)
// or while it runs. Pure.
//
// A walk is no part of that choice. It gives way first: its minutes go down in steps, by half of the planned
// ones at most, before any set is cut. From there on the choice gets the time left beside it. A walk is only
// left out by hand. Its minutes are real ones: the pace does not apply to them.
//
// Groups of muscles each have a lead, their topmost exercise. Within the time, the choice with the most
// leads wins, and among those the one of the highest value: the muscles trained (more sets add less and
// less), weighted by how much they are behind, plus a little for exercises skipped lately or high up in
// the routine. Rest times, warmup sets and the order never change.
import {
  capMinutes, estimateMinutes, GENERAL_WARMUP_SECONDS, paceOf, roundedMinutes, setSeconds, shownMinutes, slotSeconds,
  workoutSecondsLeft,
} from './logic.js';
import { musclesOf } from './muscles.js';
import { plannedCount } from './progression.js';
import { entriesOf, isCardio, sortedByStart } from './sessions.js';

/** @typedef {import('./types.js').Muscles} Muscles */
/** @typedef {import('./types.js').Plan} Plan */
/** @typedef {import('./types.js').Session} Session */
/** @typedef {import('./types.js').Shortened} Shortened */

const GROUPS = [
  ['Quadrizeps', 'Gesäß', 'Beinbeuger'],
  ['Latissimus', 'Oberer Rücken'],
  ['Brust', 'Vordere Schulter'],
];
// The muscles that count in full; all others count half.
const MAIN = new Set(['Quadrizeps', 'Gesäß', 'Beinbeuger', 'Brust', 'Latissimus', 'Oberer Rücken']);
const RECENT = 4;
const SKIP_BONUS = 0.8;
const SKIP_MOST = 3;
const ORDER_BONUS = 0.8;
// Partial choices kept per time used and number of leads, the number of such times, and of choices
// completed at the end.
const BEAM = 3;
const BUCKETS = 60;
const FINALISTS = 40;
const EPS = 1e-9;
const WALK_STEP = 5; // minutes

const sharesOf = (found) => [
  ...(found?.primary ?? []).map((muscle) => [muscle, 1]),
  ...(found?.secondary ?? []).map((muscle) => [muscle, 0.5]),
];
const doneSets = (entry) => entry.sets.filter((s) => s.type === 'work' && s.done).length;

/**
 * One slot as the choice sees it. `counts`: the numbers of work sets it may get today, ascending; `cost`: the
 * seconds each takes; `max`: the sets of the full workout. `walk`: only for a walk with something left to do,
 * the minutes of each open set; `least`: how few of them are left at most short of time; `done`: its sets ticked
 * already; `out`: left out by hand.
 * @typedef {{ exerciseId: string, name: string, ids: string[], max: number, counts: number[],
 *   cost: number[], walk?: number[], least?: number, done?: number, out?: boolean }} Candidate
 */

// From two sets, or the one there is, up to all.
function fromFewest(max) {
  const counts = [];
  for (let n = Math.min(2, max); n <= max; n += 1) counts.push(n);
  return counts;
}

const forcedOf = (force, id) => (Object.hasOwn(force, id) ? force[id] : null);

/**
 * Adds to each slot what makes it worth choosing, and weighs the muscles.
 * @param {Candidate[]} slots @param {Session[]} sessions @param {Muscles} overrides
 */
function prepare(slots, sessions, overrides) {
  const newest = sortedByStart(sessions);
  const names = [];
  const planned = [];
  const indexOf = (muscle) => {
    const i = names.indexOf(muscle);
    if (i >= 0) return i;
    planned.push(0);
    return names.push(muscle) - 1;
  };

  const leads = new Set();
  const open = [...GROUPS];
  const items = slots.map((slot, position) => {
    const found = musclesOf(slot.exerciseId, slot.name, overrides);
    const shares = sharesOf(found).map(([muscle, share]) => [indexOf(muscle), share]);
    for (const [m, share] of shares) planned[m] += share * slot.max;
    for (let g = open.length - 1; g >= 0; g -= 1) {
      if (!found?.primary.some((muscle) => open[g].includes(muscle))) continue;
      leads.add(position);
      open.splice(g, 1);
    }

    const last = newest.findIndex((session) => entriesOf(session)
      .some((e) => slot.ids.includes(e.exerciseId) && doneSets(e)));
    const skipped = last < 0 ? newest.length : last;
    return {
      counts: slot.counts,
      cost: slot.cost,
      shares,
      bonus: SKIP_BONUS * Math.min(SKIP_MOST, skipped)
        + ORDER_BONUS * (1 - (slots.length > 1 ? position / (slots.length - 1) : 0)),
    };
  });
  items.forEach((item, i) => { item.lead = leads.has(i) ? 1 : 0; });

  const k = Math.min(RECENT, newest.length);
  const done = names.map(() => 0);
  for (const entry of newest.slice(0, k).flatMap(entriesOf)) {
    const sets = doneSets(entry);
    if (!sets || isCardio(entry)) continue;
    for (const [muscle, share] of sharesOf(musclesOf(entry.exerciseId, entry.exerciseName, overrides))) {
      const m = names.indexOf(muscle);
      if (m >= 0) done[m] += share * sets;
    }
  }
  const weights = names.map((muscle, m) => {
    const need = k ? Math.max(0, 1 - done[m] / (planned[m] * k)) : 1;
    return (MAIN.has(muscle) ? 1 : 0.5) * (0.5 + need);
  });
  return { items, weights };
}

// What `add` sets of a slot add to the muscle part of the value.
function muscleGain(state, item, add, weights) {
  let gain = 0;
  for (const [m, share] of item.shares) {
    gain += weights[m] * (Math.log(1 + state.sets[m] + share * add) - Math.log(1 + state.sets[m]));
  }
  return gain;
}

/** The partial choice with one more slot decided, `count` sets of `item`. */
function extend(state, item, count, { seconds, leads, value }) {
  let { sets } = state;
  if (count) {
    sets = sets.slice();
    for (const [m, share] of item.shares) sets[m] += share * count;
  }
  // The counts as a chain to the slots before: copying a list for every partial choice would cost.
  return { seconds, leads, value, sets, last: { count, before: state.last } };
}

function countsOf(state) {
  const counts = [];
  for (let link = state.last; link; link = link.before) counts.push(link.count);
  return counts.reverse();
}

const better = (a, b) => a.leads - b.leads || (Math.abs(a.value - b.value) > EPS ? a.value - b.value : b.seconds - a.seconds);

// Keeps the best few of a bucket, and the quickest one: it may be the only one that leaves room later.
// `make` is only called for one that is kept.
function keep(bucket, rank, make) {
  let i = bucket.best.length;
  while (i > 0 && better(rank, bucket.best[i - 1]) > 0) i -= 1;
  const quickest = !bucket.quickest || rank.seconds < bucket.quickest.seconds;
  if (i >= BEAM && !quickest) return;
  const state = make();
  if (i < BEAM) {
    bucket.best.splice(i, 0, state);
    if (bucket.best.length > BEAM) bucket.best.pop();
  }
  if (quickest) bucket.quickest = state;
}

// Slot by slot, without trying every combination. `budget` must hold the fewest of every slot. `base`: the
// seconds that go by whatever is chosen.
function choose(items, weights, budget, base) {
  // Seconds the slots from i on need at least.
  const reserved = new Array(items.length + 1).fill(0);
  for (let i = items.length - 1; i >= 0; i -= 1) reserved[i] = reserved[i + 1] + items[i].cost[0];
  // Buckets a minute wide, wider for long times to keep their number down.
  const width = Math.max(60, budget / BUCKETS);

  let states = [{ seconds: base, leads: 0, value: 0, sets: new Float64Array(weights.length), last: null }];
  items.forEach((item, i) => {
    const buckets = new Map();
    for (const state of states) {
      for (let o = 0; o < item.counts.length; o += 1) {
        const seconds = state.seconds + item.cost[o];
        if (seconds + reserved[i + 1] > budget) continue;
        const count = item.counts[o];
        const rank = count
          ? { seconds, leads: state.leads + item.lead, value: state.value + item.bonus + muscleGain(state, item, count, weights) }
          : { seconds, leads: state.leads, value: state.value };
        const key = Math.floor(seconds / width) * 8 + rank.leads;
        let bucket = buckets.get(key);
        if (!bucket) buckets.set(key, bucket = { best: [], quickest: null });
        keep(bucket, rank, () => extend(state, item, count, rank));
      }
    }
    states = [...buckets.values()].flatMap(({ best, quickest }) => (best.includes(quickest) ? best : [...best, quickest]));
  });
  // Room left over goes to whatever still fits: more always adds value. Only the most promising are filled up.
  return states.sort((a, b) => better(b, a)).slice(0, FINALISTS)
    .map((state) => topUp(state, items, weights, budget))
    .reduce((a, b) => (better(b, a) > 0 ? b : a));
}

function topUp(state, items, weights, budget) {
  let { seconds, leads, value } = state;
  const counts = countsOf(state);
  const sets = state.sets.slice();
  for (;;) {
    let best = null;
    items.forEach((item, i) => {
      const next = item.counts[item.counts.indexOf(counts[i]) + 1];
      if (next === undefined) return;
      const o = item.counts.indexOf(next);
      const was = counts[i] ? item.cost[o - 1] : 0;
      const cost = item.cost[o] - was;
      if (seconds + cost > budget) return;
      const added = counts[i] ? 0 : item.lead;
      const gain = (counts[i] ? 0 : item.bonus) + muscleGain({ sets }, item, next - counts[i], weights);
      const rate = gain / cost;
      if (!best || added > best.added || (added === best.added && rate > best.rate)) best = { i, item, next, cost, gain, added, rate };
    });
    if (!best) return { seconds, leads, value, sets, counts };
    for (const [m, share] of best.item.shares) sets[m] += share * (best.next - counts[best.i]);
    counts[best.i] = best.next;
    seconds += best.cost;
    value += best.gain;
    leads += best.added;
  }
}

// The choice within `budget` seconds as estimated: all if that fits, the least if even that does not.
// `wholeFits`: every set of every slot fits by the rounded time shown for it, whatever the seconds say.
function pick(slots, sessions, overrides, budget, base, wholeFits) {
  const { items, weights } = prepare(slots, sessions, overrides);
  const result = (counts) => {
    const seconds = counts.reduce((sum, n, i) => sum + items[i].cost[items[i].counts.indexOf(n)], base);
    return { sets: counts, seconds, fits: seconds <= budget };
  };

  const all = result(items.map((item) => item.counts.at(-1)));
  if (all.fits) return all;
  if (wholeFits && all.sets.every((n, i) => n === slots[i].max)) return { ...all, fits: true };
  const least = result(items.map((item) => item.counts[0]));
  if (!least.fits) return least;
  return result(choose(items, weights, budget, base).counts);
}

const sum = (list) => list.reduce((total, n) => total + n, 0);
/** Half of a walk's planned minutes, up to the next step, but no more than all of them. @param {number} planned */
const halfOf = (planned) => Math.min(planned, Math.ceil(planned / 2 / WALK_STEP) * WALK_STEP);

const below = (minutes, step) => (Math.ceil(minutes / step) - 1) * step;

/**
 * The minutes of each walk within `room` seconds, the last one giving way first. None goes below its least,
 * whatever the room.
 * @param {Candidate[]} walks @param {number} room @returns {Map<Candidate, number>}
 */
function shareWalks(walks, room) {
  const given = new Map(walks.map((walk) => [walk, sum(walk.walk)]));
  for (const walk of [...walks].reverse()) {
    while (given.get(walk) > walk.least && sum([...given.values()]) * 60 > room + 1e-6) {
      given.set(walk, Math.max(walk.least, below(given.get(walk), WALK_STEP)));
    }
  }
  return given;
}

/**
 * The choice for all slots within `minutes`: walks give way first, everything else is chosen by pick().
 * `seconds` of the result are real ones, the pace in them.
 * @returns {Shortened}
 */
function fit(slots, sessions, overrides, minutes, pace, base, wholeFits) {
  const budget = budgetOf(minutes, pace);
  const walks = slots.filter((slot) => slot.walk);
  const others = slots.filter((slot) => !slot.walk);
  const chooseOthers = (start, whole) => {
    holdFloors(others, budget, start);
    const found = pick(others, sessions, overrides, budget, start, whole);
    return { ...found, seconds: found.seconds * pace };
  };
  if (!walks.length) return chooseOthers(base, wholeFits);

  const open = walks.filter((walk) => !walk.out);
  const least = sum(open.map((walk) => walk.least)) * 60;
  const full = base + sum(others.map((slot) => slot.cost.at(-1)));
  const whole = wholeFits && open.length === walks.length && others.every((slot) => slot.counts.at(-1) === slot.max);
  const room = (budget - full) * pace;
  let strength = { sets: others.map((slot) => slot.counts.at(-1)), seconds: full * pace };
  let given;
  if (whole) {
    given = new Map(open.map((walk) => [walk, sum(walk.walk)]));
  } else if (room + 1e-6 >= least) {
    given = shareWalks(open, room);
  } else {
    // The others have to give way too. What they leave unused goes back to the walks, in whole steps.
    const found = chooseOthers(base + least / pace, false);
    strength = { sets: found.sets, seconds: found.seconds - least };
    given = shareWalks(open, least + Math.max(0, minutes * 60 - found.seconds));
  }

  const seconds = strength.seconds + sum([...given.values()]) * 60;
  let next = 0;
  const cut = slots.map((slot) => (given.has(slot) && given.get(slot) < sum(slot.walk) ? given.get(slot) : null));
  return {
    sets: slots.map((slot) => {
      if (!slot.walk) return strength.sets[next++];
      return slot.done + (given.has(slot) ? capMinutes(slot.walk, given.get(slot)).length : 0);
    }),
    ...(cut.some((n) => n !== null) && { walk: cut }),
    seconds,
    fits: whole || minutes === null || minutes === undefined || seconds <= minutes * 60 + 1e-6,
  };
}

const budgetOf = (minutes, pace) => (minutes === null || minutes === undefined ? Infinity : (minutes * 60) / pace);

/**
 * The chosen time as it counts for a routine of `estimate` minutes: none if the whole routine is within it,
 * as after a change to a shorter routine.
 * @param {number | null} minutes @param {number} estimate
 */
export const limitFor = (minutes, estimate) => (minutes !== null && minutes < estimate ? minutes : null);

/**
 * What a training started like this says about its time: nothing if no set is cut, else the chosen minutes,
 * or without a limit (exercises left out by hand) the estimate of what is left.
 * @param {number | null} minutes the limit
 * @param {Shortened} found the choice @param {number[]} planned the sets of the full routine
 * @returns {number | undefined}
 */
export function trainingMinutes(minutes, found, planned) {
  if (found.sets.every((n, i) => n === planned[i]) && !found.walk) return undefined;
  return minutes ?? Math.min(180, Math.max(15, roundedMinutes(found.seconds)));
}

/**
 * The routine for a day with `minutes` of time (null: no limit). The whole routine also fits if the time
 * shown for it (`estimateMinutes`) does.
 * @param {Plan} plan
 * @param {string} routineId
 * @param {Session[]} sessions the finished ones, in any order
 * @param {number | null} minutes
 * @param {{ overrides?: Muscles, force?: Record<string, boolean> }} [options] `overrides`: muscles chosen by
 *   the user; `force`: by exercise id, true: must be in, false: must be out
 * @returns {Shortened}
 */
export function shortenRoutine(plan, routineId, sessions, minutes, { overrides = {}, force = {} } = {}) {
  const routine = plan.routines.find((r) => r.id === routineId);
  if (!routine) throw new Error(`Unknown routine: ${routineId}`);
  const slots = routine.blocks.flatMap((b) => b.slots).map((slot) => {
    const exercise = plan.exercises.find((e) => e.id === slot.exerciseId);
    const max = plannedCount(exercise, slot.setCount);
    const forced = forcedOf(force, exercise.id);
    let counts = [0, ...fromFewest(max)];
    if (forced !== null) counts = forced ? counts.slice(1) : [0];
    return {
      exerciseId: exercise.id,
      name: exercise.name,
      ids: [slot.exerciseId, ...slot.alternatives],
      max,
      counts,
      cost: counts.map((n) => (n ? slotSeconds(exercise, n) : 0)),
      ...(isCardio(exercise) && {
        walk: Array(max).fill(exercise.range[0]), least: halfOf(max * exercise.range[0]), done: 0, out: forced === false,
      }),
    };
  });
  const pace = paceOf(sessions);
  const wholeFits = estimateMinutes(plan, routineId, pace) <= minutes;
  return fit(slots, sessions, overrides, minutes, pace, GENERAL_WARMUP_SECONDS, wholeFits);
}

// Takes the choices below its floor from each slot as long as the time allows it, from the top.
function holdFloors(slots, budget, base) {
  let least = slots.reduce((sum, slot) => sum + slot.cost[0], base);
  for (const slot of slots) {
    const from = slot.counts.findIndex((n) => n >= slot.floor);
    if (from <= 0 || least + slot.cost[from] - slot.cost[0] > budget) continue;
    least += slot.cost[from] - slot.cost[0];
    slot.counts = slot.counts.slice(from);
    slot.cost = slot.cost.slice(from);
  }
}

/**
 * The running workout cut to the `minutes` that are left. Only open work changes: `sets` are all work sets
 * of each slot afterwards, the done ones among them; 0 takes out an exercise with nothing done. `walk`, only if
 * an open walk is shortened: its minutes still to go, per slot, else null (see capSets). An exercise
 * with done work sets gets at least two (or all, if fewer) unless the time does not allow that or it is
 * forced to end; one with only its warmup done stays. Everything stays if `shown` fits.
 * @param {Session} session the running one
 * @param {Session[]} sessions the finished ones
 * @param {number} minutes
 * @param {{ overrides?: Muscles, force?: Record<string, boolean>, pace?: number, shown?: number }} [options]
 *   `force`: by exercise id, true: must go on, false: must end here; `pace`: the one of this workout;
 *   `shown`: the remaining minutes its header shows
 * @returns {Shortened} `seconds`: still to go
 */
export function shortenWorkout(session, sessions, minutes, {
  overrides = {}, force = {}, pace = paceOf(sessions), shown = shownMinutes(workoutSecondsLeft(session, 0, null, pace)),
} = {}) {
  const slots = session.blocks.flatMap((b) => b.slots).map(({ options, entry }) => {
    const work = entry.sets.filter((s) => s.type === 'work');
    const [done, max] = [doneSets(entry), work.length];
    const started = entry.sets.some((s) => s.done);
    let counts = [max];
    if (done < max) {
      if (done) counts = Array.from({ length: max - done + 1 }, (_, i) => done + i);
      else counts = started ? fromFewest(max) : [0, ...fromFewest(max)];
      const forced = forcedOf(force, entry.exerciseId);
      if (forced) counts = counts.filter((n) => n > done);
      else if (forced === false && (done || !started)) counts = [done];
    }
    const warmups = entry.sets.filter((s) => s.type === 'warmup' && !s.done).length;
    const walk = isCardio(entry) ? work.filter((s) => !s.done).map((s) => s.value) : [];
    // Of what is planned, what was walked already counts.
    const walked = sum(work.filter((s) => s.done).map((s) => s.value));
    const least = () => Math.min(sum(walk), Math.max(0, halfOf(entry.plannedSets * entry.range[0]) - walked));
    return {
      exerciseId: entry.exerciseId,
      name: entry.exerciseName,
      ids: options,
      max,
      // The fewest an exercise already begun should end with; none if it is forced to end here.
      floor: done && forcedOf(force, entry.exerciseId) !== false ? Math.min(2, max) : 0,
      counts,
      cost: counts.map((n) => (n > done
        ? warmups * setSeconds(entry, 'warmup') + (n - done) * setSeconds(entry, 'work') : 0)),
      ...(sum(walk) > 0 && { walk, least: least(), done, out: forcedOf(force, entry.exerciseId) === false }),
    };
  });
  const started = session.blocks.some((b) => b.slots.some((s) => s.entry.sets.some((set) => set.done)));
  const base = started ? 0 : GENERAL_WARMUP_SECONDS;
  const found = fit(slots, sessions, overrides, minutes, pace, base, shown <= minutes);
  // Without any work left, nothing takes time any more.
  let left = found.seconds > base * pace ? found.seconds : 0;
  // With all of it kept, no more than the header says.
  if (found.sets.every((n, i) => n === slots[i].max) && !found.walk) left = Math.min(left, shown * 60);
  return { ...found, seconds: left, fits: found.fits || left <= minutes * 60 };
}
