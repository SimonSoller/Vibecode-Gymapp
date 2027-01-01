import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession, estimateMinutes, GENERAL_WARMUP_SECONDS, paceOf, routineSeconds, slotSeconds,
} from '../logic.js';
import { musclesOf } from '../muscles.js';
import { limitFor, shortenRoutine, shortenWorkout, trainingMinutes } from '../shorten.js';

const ex = (id, name, o = {}) => ({
  id, name, loadType: 'external', metric: 'reps', progression: 'classic', range: [8, 12], restSeconds: 75,
  startWeight: 20, weightStep: 2.5, weights: null, warmup: [], sets: [{}, {}, {}], note: '', ...o,
});
const slot = (exerciseId, setCount = null, alternatives = []) => ({ exerciseId, alternatives, setCount });
const planOf = (exercises, blocks = exercises.map((e) => [slot(e.id)])) => ({
  schemaVersion: 1, name: 'Test', exercises,
  routines: [{ id: 'r', name: 'R', blocks: blocks.map((slots) => ({ slots })) }],
});
// One finished session with these exercises, each with `sets` done work sets.
const session = (day, ids, sets = 3, done = true) => ({
  id: `s${day}`, startedAt: `2030-01-${String(day).padStart(2, '0')}T10:00:00.000Z`, bodyweight: null,
  blocks: ids.map((id) => ({
    slots: [{ entry: { exerciseId: id, exerciseName: NAMES[id], sets: Array.from({ length: sets }, () => ({ type: 'work', done })) } }],
  })),
});

const NAMES = {
  squat: 'Kniebeuge', press: 'Beinpresse', curl: 'Beinbeuger', row: 'Rudern', pull: 'Klimmzug', bench: 'Bankdrücken',
  shoulder: 'Schulterdrücken', side: 'Seitheben', biceps: 'Bizepscurl', triceps: 'Trizepsdrücken', calf: 'Wadenheben',
  abs: 'Crunch', odd: 'Etwas anderes',
};
const all = () => Object.entries(NAMES).map(([id, name]) => ex(id, name));
const pick = (...ids) => planOf(ids.map((id) => ex(id, NAMES[id])));

const planned = (plan) => plan.routines[0].blocks.flatMap((b) => b.slots)
  .map((s) => Math.min(s.setCount ?? 99, plan.exercises.find((e) => e.id === s.exerciseId).sets.length));
const secondsOf = (plan, counts) => plan.routines[0].blocks.flatMap((b) => b.slots).reduce((sum, s, i) => (counts[i]
  ? sum + slotSeconds(plan.exercises.find((e) => e.id === s.exerciseId), counts[i]) : sum), GENERAL_WARMUP_SECONDS);

test('the whole routine is unchanged if it fits, and without a limit', () => {
  const plan = pick('squat', 'bench', 'row');
  const minutes = Math.ceil(routineSeconds(plan, 'r') / 60);
  for (const time of [minutes, 180, null]) {
    assert.deepEqual(shortenRoutine(plan, 'r', [], time), { sets: [3, 3, 3], seconds: routineSeconds(plan, 'r'), fits: true });
  }
});

test('a slot has no sets or from two up to the planned ones; one planned set stays one', () => {
  const plan = planOf([ex('squat', 'Kniebeuge', { sets: [{}, {}, {}, {}] }), ex('side', 'Seitheben', { sets: [{}] }), ex('row', 'Rudern')],
    [[slot('squat')], [slot('side')], [slot('row', 2)]]);
  for (let minutes = 5; minutes <= 40; minutes += 1) {
    const { sets, seconds, fits } = shortenRoutine(plan, 'r', [], minutes);
    assert.ok([0, 2, 3, 4].includes(sets[0]) && [0, 1].includes(sets[1]) && [0, 2].includes(sets[2]), `${sets}`);
    assert.equal(seconds, secondsOf(plan, sets));
    assert.ok(fits && (seconds <= minutes * 60 || estimateMinutes(plan, 'r') <= minutes), `${minutes} min`);
  }
});

test('the leads of legs, pull and push come first', () => {
  const plan = pick('biceps', 'squat', 'press', 'row', 'pull', 'bench', 'shoulder');
  // Three minutes of warmup and two sets of three exercises.
  const { sets } = shortenRoutine(plan, 'r', [], 15);
  assert.deepEqual(sets, [0, 2, 0, 2, 0, 2, 0]);
});

test('muscles done lately and exercises done lately give way', () => {
  const plan = pick('curl', 'biceps', 'triceps');
  // Room for one exercise besides the lead.
  const minutes = Math.ceil(secondsOf(plan, [2, 2, 0]) / 60);
  assert.deepEqual(shortenRoutine(plan, 'r', [], minutes).sets, [2, 2, 0]);
  const sessions = [session(2, ['biceps']), session(1, ['biceps'])];
  assert.deepEqual(shortenRoutine(plan, 'r', sessions, minutes).sets, [2, 0, 2]);
});

test('sessions in any order, and alternatives count as done', () => {
  const plan = planOf(['curl', 'biceps', 'triceps', 'calf'].map((id) => ex(id, NAMES[id])),
    [[slot('curl')], [slot('biceps', null, ['calf'])], [slot('triceps')]]);
  const sessions = [1, 2, 3, 4, 5].map((day) => session(day, day < 3 ? ['triceps'] : ['calf']));
  const minutes = Math.ceil(secondsOf(plan, [2, 2, 0]) / 60);
  const expected = shortenRoutine(plan, 'r', sessions, minutes);
  assert.deepEqual(shortenRoutine(plan, 'r', [...sessions].reverse(), minutes), expected);
  assert.deepEqual(expected.sets, [2, 0, 2]);
});

test('muscle overrides change which exercise leads', () => {
  const plan = pick('biceps', 'odd');
  const overrides = { odd: { primary: ['Brust'], secondary: [] } };
  assert.deepEqual(shortenRoutine(plan, 'r', [], 7).sets, [2, 0]);
  assert.deepEqual(shortenRoutine(plan, 'r', [], 7, { overrides }).sets, [0, 2]);
});

test('forced in comes first, forced out stays out', () => {
  const plan = pick('squat', 'bench', 'row', 'biceps');
  const { sets } = shortenRoutine(plan, 'r', [], 15, { force: { biceps: true } });
  assert.ok(sets[3] >= 2);
  assert.equal(sets.filter(Boolean).length, 3);
  assert.deepEqual(shortenRoutine(plan, 'r', [], 180, { force: { bench: false } }).sets, [3, 0, 3, 3]);
  assert.equal(shortenRoutine(plan, 'r', [], 20, { force: { squat: false } }).sets[0], 0);
});

test('forced exercises beyond the time get their fewest sets', () => {
  const plan = pick('squat', 'bench', 'row', 'biceps');
  const force = { squat: true, bench: true, row: true, biceps: true };
  const result = shortenRoutine(plan, 'r', [], 15, { force });
  assert.deepEqual(result, { sets: [2, 2, 2, 2], seconds: secondsOf(plan, [2, 2, 2, 2]), fits: false });
});

test('nothing is changed, and the same input gives the same answer', () => {
  const plan = planOf(all());
  const sessions = [session(1, ['squat', 'row']), session(3, ['bench'])];
  const overrides = { odd: { primary: ['Waden'], secondary: [] } };
  const force = { calf: true };
  const before = JSON.stringify([plan, sessions, overrides, force]);
  const first = shortenRoutine(plan, 'r', sessions, 30, { overrides, force });
  assert.deepEqual(shortenRoutine(plan, 'r', sessions, 30, { overrides, force }), first);
  assert.equal(JSON.stringify([plan, sessions, overrides, force]), before);
});

test('createSession with counts leaves out slots and empty blocks', () => {
  const plan = planOf(['squat', 'bench', 'row', 'calf'].map((id) => ex(id, NAMES[id], { warmup: [{}] })),
    [[slot('squat')], [slot('bench'), slot('row', 2)], [slot('calf')]]);
  const made = createSession(plan, 'r', [], { id: 'n', now: '2030-02-01T10:00:00.000Z' }, [2, 0, 2, 0]);
  const slots = made.blocks.map((b) => b.slots.map((s) => [
    s.entry.exerciseId, s.setCount, s.entry.plannedSets, s.entry.sets.map((x) => x.type),
  ]));
  assert.deepEqual(slots, [
    [['squat', 2, 2, ['warmup', 'work', 'work']]],
    [['row', 2, 2, ['warmup', 'work', 'work']]],
  ]);
  const start = { id: 'n', now: '2030-02-01T10:00:00.000Z' };
  assert.deepEqual(createSession(plan, 'r', [], start, [3, 3, 2, 3]), createSession(plan, 'r', [], start));
});

// ---------- Against trying everything ----------

// The rules once more, written the plain way.
function rate(plan, sessions, counts) {
  const slots = plan.routines[0].blocks.flatMap((b) => b.slots);
  const exercises = slots.map((s) => plan.exercises.find((e) => e.id === s.exerciseId));
  const shares = exercises.map((e) => {
    const found = musclesOf(e.id, e.name);
    return [...(found?.primary ?? []).map((m) => [m, 1]), ...(found?.secondary ?? []).map((m) => [m, 0.5])];
  });
  const full = planned(plan);
  const newest = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const k = Math.min(4, newest.length);
  const total = (list, muscle) => list.reduce((sum, n, i) => sum + n * (shares[i].find(([m]) => m === muscle)?.[1] ?? 0), 0);
  let value = 0;
  for (const muscle of new Set(shares.flat().map(([m]) => m))) {
    let done = 0;
    for (const s of newest.slice(0, k)) {
      for (const { entry } of s.blocks.flatMap((b) => b.slots)) {
        const found = musclesOf(entry.exerciseId, entry.exerciseName);
        const share = found?.primary.includes(muscle) ? 1 : found?.secondary.includes(muscle) ? 0.5 : 0;
        done += share * entry.sets.filter((x) => x.done).length;
      }
    }
    const need = k ? Math.max(0, 1 - done / (total(full, muscle) * k)) : 1;
    const main = ['Quadrizeps', 'Gesäß', 'Beinbeuger', 'Brust', 'Latissimus', 'Oberer Rücken'].includes(muscle);
    value += (main ? 1 : 0.5) * (0.5 + need) * Math.log(1 + total(counts, muscle));
  }
  counts.forEach((n, i) => {
    if (!n) return;
    const found = newest.findIndex((s) => s.blocks.flatMap((b) => b.slots)
      .some(({ entry }) => entry.exerciseId === slots[i].exerciseId && entry.sets.some((x) => x.done)));
    value += 0.8 * Math.min(3, found < 0 ? newest.length : found) + 0.8 * (1 - (slots.length > 1 ? i / (slots.length - 1) : 0));
  });
  const groups = [['Quadrizeps', 'Gesäß', 'Beinbeuger'], ['Latissimus', 'Oberer Rücken'], ['Brust', 'Vordere Schulter']];
  const leads = new Set(groups.map((group) => exercises
    .findIndex((e) => musclesOf(e.id, e.name)?.primary.some((m) => group.includes(m)))).filter((i) => i >= 0));
  return { value, leads: [...leads].filter((i) => counts[i]).length };
}

function everything(plan) {
  return planned(plan).reduce((lists, max) => {
    const options = [0];
    for (let n = Math.min(2, max); n <= max; n += 1) options.push(n);
    return lists.flatMap((list) => options.map((n) => [...list, n]));
  }, [[]]);
}

// A seeded generator (mulberry32).
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function randomCase(seed) {
  const next = random(seed);
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const ids = Object.keys(NAMES).sort(() => next() - 0.5).slice(0, int(2, 6));
  const plan = planOf(ids.map((id) => ex(id, NAMES[id], {
    sets: Array.from({ length: int(1, 5) }, () => ({})), warmup: Array.from({ length: int(0, 2) }, () => ({})),
    restSeconds: int(2, 12) * 15,
  })));
  const sessions = Array.from({ length: int(0, 6) }, (_, i) => session(i + 1, ids.filter(() => next() < 0.5), int(1, 4)));
  const minutes = int(5, Math.ceil(routineSeconds(plan, 'r') / 60));
  return { plan, sessions, minutes };
}

test('close to the best of every combination, within the time and never with fewer leads', () => {
  let worst = 1;
  for (let seed = 1; seed <= 600; seed += 1) {
    const { plan, sessions, minutes } = randomCase(seed);
    if (estimateMinutes(plan, 'r') <= minutes) {
      assert.deepEqual(shortenRoutine(plan, 'r', sessions, minutes).sets, planned(plan), `seed ${seed}: shown time`);
      continue;
    }
    const fitting = everything(plan).filter((counts) => secondsOf(plan, counts) <= minutes * 60);
    const rated = fitting.map((counts) => rate(plan, sessions, counts));
    const leads = Math.max(...rated.map((r) => r.leads));
    const best = Math.max(...rated.filter((r) => r.leads === leads).map((r) => r.value));
    const result = shortenRoutine(plan, 'r', sessions, minutes);
    const got = rate(plan, sessions, result.sets);
    assert.ok(result.fits && secondsOf(plan, result.sets) <= minutes * 60, `seed ${seed}: over the time`);
    assert.equal(got.leads, leads, `seed ${seed}: leads`);
    if (best > 0) worst = Math.min(worst, got.value / best);
  }
  assert.ok(worst >= 0.99, `worst share of the best: ${worst}`);
});

// A running workout of the case with random sets ticked, and every choice its rules allow.
function runningCase(seed) {
  const { plan, sessions } = randomCase(seed);
  const next = random(seed + 7919);
  const session = createSession(plan, 'r', [], { id: 'n', now: '2030-02-01T10:00:00.000Z' });
  const entries = session.blocks.map((b) => b.slots[0].entry);
  for (const entry of entries) {
    if (next() < 0.5) continue;
    const share = next();
    for (const set of entry.sets) set.done = next() < share;
  }
  const force = Object.fromEntries(entries.filter(() => next() < 0.15).map((e) => [e.exerciseId, false]));
  const work = entries.map((e) => e.sets.filter((s) => s.type === 'work'));
  const done = work.map((sets) => sets.filter((s) => s.done).length);
  const open = (i, n) => (n > done[i]
    ? entries[i].sets.filter((s) => s.type === 'warmup' && !s.done).length * 60 + (n - done[i]) * (45 + entries[i].restSeconds) : 0);
  const base = entries.some((e) => e.sets.some((s) => s.done)) ? 0 : GENERAL_WARMUP_SECONDS;
  const time = (counts) => counts.reduce((sum, n, i) => sum + open(i, n), base);
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  let options = entries.map((entry, i) => {
    const max = work[i].length;
    const off = force[entry.exerciseId] === false;
    if (done[i] === max) return [max];
    if (done[i]) return off ? [done[i]] : range(done[i], max);
    if (entry.sets.some((s) => s.done)) return range(Math.min(2, max), max);
    return off ? [0] : [0, ...range(Math.min(2, max), max)];
  });
  const all = options.map((list) => list.at(-1));
  const minutes = 1 + Math.floor(next() * Math.ceil(time(all) / 60));
  // Two sets for what was begun, from the top, as long as the time allows.
  let least = time(options.map((list) => list[0]));
  options = options.map((list, i) => {
    if (!done[i] || done[i] === work[i].length || list.length === 1) return list;
    const raised = list.filter((n) => n >= Math.min(2, work[i].length));
    const more = open(i, raised[0]) - open(i, list[0]);
    if (least + more > minutes * 60) return list;
    least += more;
    return raised;
  });
  return { plan, sessions, session, minutes, force, options, all, done, time };
}

test('the running workout: close to the best of every allowed choice, two sets for what was begun', () => {
  let worst = 1;
  let held = 0;
  for (let seed = 1; seed <= 600; seed += 1) {
    const { plan, sessions, session, minutes, force, options, all, done, time } = runningCase(seed);
    const result = shortenWorkout(session, sessions, minutes, { force, pace: 1 });
    const whole = all.every((n, i) => n === planned(plan)[i]);
    if (time(all) <= minutes * 60 || (whole && Math.ceil(time(all) / 60) <= minutes)) {
      assert.deepEqual(result.sets, all, `seed ${seed}: all fits`);
      continue;
    }
    result.sets.forEach((n, i) => assert.ok(options[i].includes(n), `seed ${seed}: ${result.sets} at ${i}`));
    held += options.filter((list, i) => done[i] === 1 && list[0] === 2).length;
    const everyOne = options.reduce((lists, list) => lists.flatMap((l) => list.map((n) => [...l, n])), [[]]);
    const fitting = everyOne.filter((counts) => time(counts) <= minutes * 60);
    // Nothing left to do always fits.
    assert.equal(result.fits, fitting.length > 0 || !options.some((list, i) => list[0] > done[i]), `seed ${seed}: fits`);
    if (!fitting.length) {
      assert.deepEqual(result.sets, options.map((list) => list[0]), `seed ${seed}: least`);
      continue;
    }
    const rated = fitting.map((counts) => rate(plan, sessions, counts));
    const leads = Math.max(...rated.map((r) => r.leads));
    const best = Math.max(...rated.filter((r) => r.leads === leads).map((r) => r.value));
    const got = rate(plan, sessions, result.sets);
    assert.ok(time(result.sets) <= minutes * 60, `seed ${seed}: over the time`);
    assert.equal(got.leads, leads, `seed ${seed}: leads`);
    if (best > 0) worst = Math.min(worst, got.value / best);
  }
  assert.ok(held > 20, `${held} held at two sets`);
  assert.ok(worst >= 0.99, `worst share of the best: ${worst}`);
});

test('the time shown for a routine counts as fitting it, a minute less does not', () => {
  const plan = planOf([ex('squat', 'Kniebeuge'), ex('bench', 'Bankdrücken'), ex('row', 'Rudern'), ex('side', 'Seitheben', { restSeconds: 90 })]);
  // 180 s, three exercises of 360 s and one of 405 s: 27.75 min, shown as 30. With more rest, 31.75 as 30.
  const long = planOf(plan.exercises.map((e) => ({ ...e, restSeconds: e.id === 'side' ? 90 : 95 })));
  assert.equal(estimateMinutes(long, 'r'), 30);
  assert.ok(routineSeconds(long, 'r') > 30 * 60);
  assert.deepEqual(shortenRoutine(long, 'r', [], 30), { sets: [3, 3, 3, 3], seconds: routineSeconds(long, 'r'), fits: true });
  assert.ok(shortenRoutine(long, 'r', [], 29).sets.some((n) => n < 3));
  // Forced out, the rest is compared exactly.
  const without = shortenRoutine(long, 'r', [], 30, { force: { side: false } });
  assert.ok(without.sets[3] === 0 && without.seconds <= 30 * 60);
  // The pace counts in the shown time too.
  const slow = some(1.5, 1.5, 1.5, 1.5);
  const shown = estimateMinutes(long, 'r', 1.5);
  assert.deepEqual(shortenRoutine(long, 'r', slow, shown).sets, [3, 3, 3, 3]);
});

test('shortenWorkout: the minutes of the header count as fitting, a minute less does not', () => {
  const session = running();
  // 1860 s: 31 min.
  assert.deepEqual(shorten(session, 31).sets, [3, 3, 3, 3]);
  assert.ok(shorten(session, 30).sets.some((n) => n < 3));
  // Counted down since the last tick, the header says less than the sets add up to.
  const counted = shorten(session, 28, { shown: 28 });
  assert.deepEqual(counted, { sets: [3, 3, 3, 3], seconds: 28 * 60, fits: true });
  assert.ok(shorten(session, 27, { shown: 28 }).sets.some((n) => n < 3));
});

test('shortenWorkout: what was begun gets two sets unless the time or the hand says otherwise', () => {
  const session = running(['squat', 'bench'], []);
  tickSet(session, 0, 0);
  assert.equal(shorten(session, 3).sets[0], 2, 'one more set of the squat rather than none');
  assert.equal(shorten(session, 1).sets[0], 1, 'no time even for that');
  assert.equal(shorten(session, 1).fits, true);
  assert.equal(shorten(session, 30, { force: { squat: false } }).sets[0], 1);
});

test('20 slots are quick', () => {
  const names = Object.values(NAMES);
  const plan = planOf(Array.from({ length: 20 }, (_, i) => ex(`e${i}`, names[i % names.length], {
    sets: [{}, {}, {}, {}], warmup: i < 4 ? [{}, {}] : [], restSeconds: 60 + (i % 5) * 30,
  })));
  const start = performance.now();
  for (const minutes of [30, 60, 90, 120]) assert.ok(shortenRoutine(plan, 'r', [], minutes).fits);
  // Generous: a slow machine must not fail it.
  assert.ok(performance.now() - start < 4000);
});

// ---------- The pace ----------

// A finished training that took `ratio` times what the app would have estimated for its `work` done sets.
const timed = (day, ratio, work = 5) => {
  const start = Date.parse(`2030-03-${String(day).padStart(2, '0')}T10:00:00.000Z`);
  const sets = [{ type: 'warmup', done: true }, ...Array.from({ length: work }, () => ({ type: 'work', done: true })),
    { type: 'work', done: false }];
  // 180 s of general warmup, 60 s of warmup set and 45 + 75 s per work set.
  const estimate = 180 + 60 + work * 120;
  return {
    id: `t${day}`, startedAt: new Date(start).toISOString(), endedAt: new Date(start + ratio * estimate * 1000).toISOString(),
    blocks: [{ slots: [{ entry: { exerciseId: 'row', exerciseName: 'Rudern', metric: 'reps', range: [8, 12], restSeconds: 75, sets } }] }],
  };
};
const some = (...ratios) => ratios.map((ratio, i) => timed(i + 1, ratio));

test('paceOf: the median of the last trainings, within bounds', () => {
  assert.equal(paceOf([]), 1);
  assert.equal(paceOf(some(1.3, 1.3, 1.3)), 1, 'three are too few');
  assert.equal(paceOf(some(1.2, 1.3, 1.4, 1.3)), 1.3);
  assert.equal(paceOf(some(1.2, 1.3, 1.2, 1.3)), 1.25);
  assert.equal(paceOf(some(1.1, 1.1, 1.1, 1.1)), 1, 'close to the estimate');
  assert.equal(paceOf(some(0.9, 0.9, 0.9, 0.9)), 1);
  assert.equal(paceOf(some(1.8, 1.8, 1.8, 1.8)), 1.5);
  assert.equal(paceOf(some(0.6, 0.6, 0.6, 0.6)), 0.75);
});

test('paceOf: leaves out short, implausible, unfinished and older trainings', () => {
  const four = some(1.3, 1.3, 1.3, 1.3);
  assert.equal(paceOf([...some(1.3, 1.3, 1.3), timed(10, 1.3, 4)]), 1, 'four work sets say too little');
  assert.equal(paceOf([...some(1.3, 1.3, 1.3), timed(10, 3)]), 1);
  assert.equal(paceOf([...some(1.3, 1.3, 1.3), timed(10, 0.4)]), 1);
  assert.equal(paceOf([...some(1.3, 1.3, 1.3), { ...timed(10, 1.3), endedAt: null }]), 1);
  // Only the last eight finished ones: four old slow ones no longer count.
  const later = Array.from({ length: 8 }, (_, i) => timed(i + 10, 1));
  assert.equal(paceOf([...four, ...later]), 1);
  assert.equal(paceOf([...later.slice(0, 3), ...four.map((s, i) => timed(i + 20, 1.4))]), 1.4);
});

test('paceOf: a forgotten finish counts once its duration is corrected', () => {
  const sessions = [...some(1.3, 1.3, 1.3), timed(10, 12)];
  assert.equal(paceOf(sessions), 1);
  // A change replaces the array, as in the app.
  assert.equal(paceOf([...sessions.slice(0, 3), timed(10, 1.3)]), 1.3);
});

test('the pace is in every estimate', () => {
  const plan = pick('squat', 'bench', 'row');
  const slow = some(1.4, 1.4, 1.4, 1.4);
  const full = routineSeconds(plan, 'r');
  assert.equal(routineSeconds(plan, 'r', 1.4), full * 1.4);
  assert.equal(estimateMinutes(plan, 'r', 1.4), Math.round((full * 1.4) / 300) * 5);
  const minutes = Math.ceil(full / 60);
  const cut = shortenRoutine(plan, 'r', slow, minutes);
  assert.ok(cut.sets.some((n) => n < 3), 'no longer fits');
  assert.equal(cut.seconds, secondsOf(plan, cut.sets) * 1.4);
  assert.ok(cut.fits && cut.seconds <= minutes * 60);
});

// ---------- The running workout ----------

const running = (ids = ['squat', 'bench', 'row', 'biceps'], warmup = [{}]) => createSession(
  planOf(ids.map((id) => ex(id, NAMES[id], { warmup }))), 'r', [], { id: 'n', now: '2030-02-01T10:00:00.000Z' });
const entryAt = (session, i) => session.blocks[i].slots[0].entry;
const tickSet = (session, i, ...sets) => { for (const s of sets) entryAt(session, i).sets[s].done = true; };
// A warmup set takes 60 s, a work set 120 s.
const shorten = (session, minutes, options) => shortenWorkout(session, [], minutes, options);

test('shortenWorkout: untouched exercises get nothing or from two sets up, all open work counts', () => {
  const session = running();
  const whole = shorten(session, 180);
  assert.deepEqual(whole, { sets: [3, 3, 3, 3], seconds: 180 + 4 * 420, fits: true });
  // General warmup, then three leads with two sets each.
  assert.deepEqual(shorten(session, 18), { sets: [2, 2, 2, 0], seconds: 180 + 3 * 300, fits: true });
});

test('shortenWorkout: done sets stay, an exercise begun may end early, its warmup no longer counts', () => {
  const session = running();
  tickSet(session, 0, 0, 1); // warmup and one work set of the squat
  const before = JSON.stringify(session);
  assert.deepEqual(shorten(session, 1), { sets: [1, 0, 0, 0], seconds: 0, fits: true });
  assert.deepEqual(shorten(session, 4).sets, [3, 0, 0, 0]);
  const five = shorten(session, 5);
  assert.deepEqual(five.sets, [3, 0, 0, 0], 'two sets of what was begun come before a new exercise');
  assert.equal(five.seconds, 240);
  assert.equal(JSON.stringify(session), before, 'nothing changed');
  tickSet(session, 0, 2, 3);
  assert.equal(shorten(session, 30).sets[0], 3);
});

test('shortenWorkout: only the warmup done keeps the exercise; forced out and in', () => {
  const session = running();
  tickSet(session, 3, 0); // the warmup of the curls
  assert.ok(shorten(session, 5).sets[3] === 2);
  assert.equal(shorten(session, 5, { force: { biceps: false } }).sets[3], 2);
  tickSet(session, 1, 0, 1);
  const forced = shorten(session, 180, { force: { bench: false, squat: false } });
  assert.deepEqual(forced.sets.slice(0, 2), [0, 1]);
  const over = shorten(session, 5, { force: { squat: true } });
  assert.equal(over.sets[0], 2);
  assert.equal(over.fits, false);
});

test('shortenWorkout: a finished exercise is left as it is, and the pace counts', () => {
  const session = running(['squat', 'bench'], []);
  tickSet(session, 0, 0, 1, 2);
  assert.deepEqual(shorten(session, 6, { pace: 1.5 }), { sets: [3, 2], seconds: 360, fits: true });
  assert.deepEqual(shorten(session, 5, { pace: 1.5 }), { sets: [3, 0], seconds: 0, fits: true });
  assert.equal(shortenWorkout(session, some(1.5, 1.5, 1.5, 1.5), 6).seconds, 360);
});

test('a time of the whole routine or more is no limit for it', () => {
  assert.equal(limitFor(60, 70), 60);
  assert.equal(limitFor(70, 70), null);
  assert.equal(limitFor(60, 40), null);
  assert.equal(limitFor(null, 40), null);
});

test('what a training says about its time: nothing uncut, the limit, else the estimate of what is left', () => {
  const found = (sets, minutes) => ({ sets, seconds: minutes * 60, fits: true });
  assert.equal(trainingMinutes(40, found([3, 3], 38), [3, 3]), undefined);
  assert.equal(trainingMinutes(null, found([3, 3], 38), [3, 3]), undefined);
  assert.equal(trainingMinutes(40, found([3, 0], 38), [3, 3]), 40);
  assert.equal(trainingMinutes(null, found([3, 0], 38), [3, 3]), 40);
  assert.equal(trainingMinutes(null, found([3, 0], 36), [3, 3]), 35);
  assert.equal(trainingMinutes(null, found([2, 0], 9), [3, 3]), 15);
  assert.equal(trainingMinutes(null, found([3, 0], 200), [3, 3]), 180);
});
