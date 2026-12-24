import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../logic.js';
import { createBackup, validateBackup, validatePlan } from '../formats.js';
import { withExercise } from '../plan.js';

const demo = () => validatePlan(JSON.parse(readFileSync(new URL('../demo-plan.json', import.meta.url)))).plan;

const ex = (o = {}) => ({
  id: 'x', name: 'X', loadType: 'external', metric: 'reps', progression: 'classic', range: [8, 12],
  restSeconds: 90, startWeight: 20, weightStep: 2.5, weights: null, warmup: [],
  sets: [{}, {}, {}], note: '', ...o,
});
/** history item from [weight, value, rir] triples */
const h = (triples, plannedSets = 3) => ({
  sessionId: 's', startedAt: '2030-01-01T00:00:00Z', plannedSets,
  sets: triples.map(([weight, value, rir = 1]) => ({ weight, value, rir })),
});
const brief = (list) => list.map((s) => [s.weight, s.value, s.action]);
const suggest = (o, history, n = null) => brief(L.suggestSets(ex(o), history, n));

test('nextWeight: step, direction, assisted, floor at 0, float noise', () => {
  assert.equal(L.nextWeight(ex(), 20, 1), 22.5);
  assert.equal(L.nextWeight(ex(), 20, -1), 17.5);
  assert.equal(L.nextWeight(ex({ loadType: 'assisted', weightStep: 5 }), 20, 1), 15);
  assert.equal(L.nextWeight(ex({ loadType: 'assisted', weightStep: 5 }), 20, -1), 25);
  assert.equal(L.nextWeight(ex({ loadType: 'assisted', weightStep: 5 }), 3, 1), 0);
  assert.equal(L.nextWeight(ex(), 0, -1), 0);
  assert.equal(L.nextWeight(ex({ weightStep: 1.25 }), 6.25, 1), 7.5);
  assert.equal(L.nextWeight(ex({ weightStep: 0.1 }), 0.2, 1), 0.3);
  assert.equal(L.nextWeight(ex({ weightStep: null }), 20, 1), 20);
});

test('nextWeight: list wins, strictly beyond, stops at the ends', () => {
  const list = ex({ weights: [10, 12.5, 20] });
  assert.equal(L.nextWeight(list, 12.5, 1), 20);
  assert.equal(L.nextWeight(list, 11, 1), 12.5);
  assert.equal(L.nextWeight(list, 11, -1), 10);
  assert.equal(L.nextWeight(list, 20, 1), 20);
  assert.equal(L.nextWeight(list, 10, -1), 10);
  assert.equal(L.nextWeight(ex({ loadType: 'assisted', weights: [10, 12.5, 20] }), 20, 1), 12.5);
});

test('no history: start weight, lower bound, shortened set count', () => {
  assert.deepEqual(L.suggestSets(ex(), [], 2), Array(2).fill({ weight: 20, value: 8, action: 'start', previous: null }));
  assert.equal(L.suggestSets(ex(), [], null).length, 3);
  assert.equal(L.suggestSets(ex(), [], 9).length, 3);
});

test('in-range verdicts: rir 2 adds two, otherwise one, capped at the top', () => {
  const history = [h([[20, 9, 2], [20, 9, 0], [20, 11, 2]])];
  for (const progression of ['classic', 'dynamic']) {
    assert.deepEqual(suggest({ progression }, history),
      [[20, 11, 'more-reps'], [20, 10, 'plus-one'], [20, 12, 'more-reps']]);
  }
  assert.deepEqual(suggest({}, [h([[20, 9, null]], 1)], 1), [[20, 10, 'plus-one']]);
});

test('seconds use +10 / +5', () => {
  assert.deepEqual(suggest({ metric: 'seconds', range: [30, 60] }, [h([[0, 40, 2], [0, 40, 1], [0, 58, 0]])]),
    [[0, 50, 'more-reps'], [0, 45, 'plus-one'], [0, 60, 'plus-one']]);
});

test('classic: increase only when all planned sets reach the top', () => {
  assert.deepEqual(suggest({}, [h([[20, 12], [20, 12], [20, 13]])]), Array(3).fill([22.5, 8, 'increase']));
  // one set short of plannedSets: hold instead; missing set judged like the last one
  assert.deepEqual(suggest({}, [h([[20, 12], [20, 12]])]), Array(3).fill([20, 12, 'hold']));
  // one set not at top
  assert.deepEqual(suggest({}, [h([[20, 12], [20, 10], [20, 7]])]),
    [[20, 12, 'hold'], [20, 11, 'plus-one'], [20, 8, 'repeat']]);
  // a finished short routine (2 planned) does count
  assert.deepEqual(suggest({}, [h([[20, 12], [20, 12]], 2)]), Array(3).fill([22.5, 8, 'increase']));
});

test('classic: base weight is the easiest used', () => {
  assert.deepEqual(suggest({}, [h([[25, 12], [20, 12], [22.5, 12]])]), Array(3).fill([22.5, 8, 'increase']));
  assert.deepEqual(suggest({ loadType: 'assisted', weightStep: 5 }, [h([[20, 12], [30, 12], [25, 12]])]),
    Array(3).fill([25, 8, 'increase']));
});

test('classic: decrease only after two failures at the same base', () => {
  const fail = h([[20, 8], [20, 7], [20, 9]]);
  assert.deepEqual(suggest({}, [fail]), [[20, 9, 'plus-one'], [20, 8, 'repeat'], [20, 10, 'plus-one']]);
  assert.deepEqual(suggest({}, [fail, fail]), Array(3).fill([17.5, 8, 'decrease']));
  assert.equal(suggest({}, [fail, h([[22.5, 5]])])[1][2], 'repeat');
  assert.equal(suggest({}, [fail, h([[20, 9]]), fail])[1][2], 'repeat');
  assert.deepEqual(suggest({ loadType: 'assisted', weightStep: 5 }, [fail, fail]), Array(3).fill([25, 8, 'decrease']));
  assert.deepEqual(suggest({ weightStep: null }, [fail, fail]), Array(3).fill([20, 8, 'repeat']));
});

test('top weight reached: hold at the upper bound', () => {
  const top = [h([[30, 12], [30, 12], [30, 12]])];
  for (const progression of ['classic', 'dynamic']) {
    assert.deepEqual(suggest({ progression, weights: [20, 30] }, top), Array(3).fill([30, 12, 'hold']));
  }
  assert.deepEqual(suggest({ loadType: 'assisted' }, [h([[0, 12]], 1)], 1), [[0, 12, 'hold']]);
});

test('dynamic: each set progresses on its own', () => {
  const o = { progression: 'dynamic' };
  assert.deepEqual(suggest(o, [h([[25, 12], [22.5, 10, 2], [20, 7]])]),
    [[27.5, 8, 'increase'], [22.5, 12, 'more-reps'], [20, 8, 'repeat']]);
  assert.deepEqual(suggest({ ...o, loadType: 'assisted', weightStep: 5 }, [h([[20, 12]])], 1), [[15, 8, 'increase']]);
});

test('dynamic: decrease needs the next older entry with that set, same weight', () => {
  const o = { progression: 'dynamic' };
  const fail = h([[20, 10], [20, 7]]);
  const without = h([[20, 10]]); // has no second set, so it is skipped for set 2
  assert.deepEqual(suggest(o, [fail, without, fail], 2)[1], [17.5, 8, 'decrease']);
  assert.deepEqual(suggest(o, [fail, h([[20, 10], [22.5, 7]])], 2)[1], [20, 8, 'repeat']);
  assert.deepEqual(suggest(o, [fail, h([[20, 10], [20, 8]]), fail], 2)[1], [20, 8, 'repeat']);
});

test('dynamic: missing set falls back to older entry, then to the last set of the newest', () => {
  const o = { progression: 'dynamic' };
  assert.deepEqual(suggest(o, [h([[25, 9]]), h([[20, 9], [15, 9]])]),
    [[25, 10, 'plus-one'], [15, 10, 'plus-one'], [25, 10, 'plus-one']]);
});

test('previous is set i of the newest entry', () => {
  const out = L.suggestSets(ex({ progression: 'dynamic' }), [h([[20, 9, 0]]), h([[20, 9], [20, 8]])], null);
  assert.deepEqual(out.map((s) => s.previous), [{ weight: 20, value: 9, rir: 0 }, null, null]);
});

const entry = (exerciseId, sets, o = {}) => ({ exerciseId, plannedSets: 3, note: '', sets, ...o });
const work = (value, done = true) => ({ type: 'work', weight: 20, value, rir: 1, done });
const session = (id, day, entries, o = {}) => ({
  id, startedAt: `2030-01-0${day}T18:00:00.000Z`, endedAt: null, bodyweight: null,
  blocks: entries.map((e) => ({ slots: [{ options: [e.exerciseId], setCount: null, entry: e }] })), ...o,
});

test('getHistory: newest first regardless of input order, only done work sets', () => {
  const a = session('a', 1, [entry('x', [work(8)])]);
  const b = session('b', 2, [entry('x', [{ ...work(5), type: 'warmup' }, work(9), work(10, false)])]);
  const c = session('c', 3, [entry('x', [work(11, false)]), entry('y', [work(1)])]);
  const expected = L.getHistory([a, b, c], 'x');
  assert.deepEqual(expected.map((e) => [e.sessionId, e.sets.map((s) => s.value)]), [['b', [9]], ['a', [8]]]);
  for (const order of [[c, a, b], [b, c, a], [c, b, a]]) assert.deepEqual(L.getHistory(order, 'x'), expected);
});

test('createEntry: warmups first, fixed target RIR, note carried over', () => {
  const e = ex({ warmup: [{}], note: 'Plan' });
  const fresh = L.createEntry(e, 2, []);
  assert.equal(fresh.plannedSets, 2);
  assert.equal(fresh.note, 'Plan');
  assert.deepEqual(fresh.sets.map((s, i) => [s.type, s.weight, s.value, L.targetRir(fresh, i), s.action, s.rir, s.done]), [
    ['warmup', 12.5, 5, null, null, null, false],
    ['work', 20, 8, '0–1', 'start', null, false],
    ['work', 20, 8, '0', 'start', null, false],
  ]);
  const old = session('a', 1, [entry('x', [work(8)], { note: 'alt' })]);
  const mid = session('b', 2, [entry('x', [work(8)], { note: 'neu' })]);
  const empty = session('c', 3, [entry('x', [work(8)])]);
  assert.equal(L.createEntry(e, null, [mid, old]).note, 'neu');
  assert.equal(L.createEntry(e, null, [old, empty, mid]).note, 'Plan');
});

const warm = (props, count, weight, options) => L.suggestWarmup(ex(props), count, weight, options)
  .map((s) => [s.weight, s.value]);

test('suggestWarmup: examples', () => {
  const used = [32, 41, 50, 59, 68, 77];
  assert.deepEqual(warm({ weightStep: 5 }, 2, 100, { used }), [[50, 5], [77, 3]]);
  assert.deepEqual(warm({ loadType: 'assisted', weightStep: 5 }, 1, 30, { bodyweight: 80 }), [[50, 5]]);
  assert.deepEqual(warm({ loadType: 'assisted', weightStep: 5 }, 1, 30), [[50, 5]]); // 75 kg assumed
  assert.deepEqual(warm({ weightStep: 5 }, 1, 60), [[35, 5]]);
  assert.deepEqual(warm({ weightStep: 1.25 }, 1, 10), [[6.25, 5]]);
});

test('suggestWarmup: schemes, seconds, bodyweight share', () => {
  assert.deepEqual(warm({}, 0, 100), []);
  assert.deepEqual(warm({}, 3, 100), [[40, 8], [60, 5], [80, 3]]);
  assert.deepEqual(warm({}, 4, 100), [[40, 8], [55, 6], [70, 4], [85, 2]]);
  assert.deepEqual(warm({}, 5, 100).map(([, reps]) => reps), [8, 7, 5, 4, 2]);
  assert.deepEqual(warm({ metric: 'seconds', range: [30, 60] }, 2, 40), [[20, 15], [30, 15]]);
  // Added weight: 60 % of 80 + 40 kg is less than the body alone.
  assert.deepEqual(warm({ loadType: 'bodyweight' }, 1, 40, { bodyweight: 80 }), [[0, 5]]);
  assert.deepEqual(warm({ loadType: 'bodyweight' }, 1, 100, { bodyweight: 80 }), [[27.5, 5]]);
  // A hyperextension moves 60 % of the body only.
  assert.deepEqual(warm({ name: 'Hyperextension', loadType: 'bodyweight' }, 1, 40, { bodyweight: 80 }), [[5, 5]]);
});

test('suggestWarmup: weights that exist, below the working weight, never falling', () => {
  assert.deepEqual(warm({ weights: [10, 12.5, 15, 20, 25, 30] }, 2, 25), [[12.5, 5], [20, 3]]);
  assert.deepEqual(warm({ weights: [20, 30] }, 2, 20), [[20, 5], [20, 3]]);
  assert.deepEqual(warm({ weightStep: 5 }, 3, 10).map(([w]) => w), [5, 5, 5]);
  assert.deepEqual(warm({ weightStep: null }, 1, 100), [[60, 5]]);
  // Too far from the target to count.
  assert.deepEqual(warm({ weightStep: 5 }, 1, 100, { used: [52] }), [[60, 5]]);
  assert.deepEqual(warm({ weightStep: 5 }, 1, 100, { used: [57] }), [[57, 5]]);
});

test('suggestWarmup: always count sets of numbers, never negative or too heavy', () => {
  for (const loadType of ['external', 'bodyweight', 'assisted']) {
    for (const extra of [{}, { weightStep: null }, { weights: [0, 5, 10] }]) {
      for (const work of [0, 1, 2.5, 3.75, 57, 200, Number.NaN, undefined]) {
        for (let count = 0; count <= 5; count += 1) {
          const sets = L.suggestWarmup(ex({ loadType, ...extra }), count, work, { bodyweight: 60, used: [0, 4, 62] });
          assert.equal(sets.length, count);
          const signed = sets.map((s) => (loadType === 'assisted' ? -s.weight : s.weight));
          const top = work > 0 ? work : 0;
          sets.forEach((s, i) => {
            assert.ok(Number.isFinite(s.weight) && s.weight >= 0 && Number.isFinite(s.value) && s.value > 0);
            if (i) assert.ok(signed[i] >= signed[i - 1]);
            // A list cannot offer less assistance than it holds.
            if (!extra.weights) assert.ok(signed[i] <= (loadType === 'assisted' ? -top : top));
          });
        }
      }
    }
  }
});

test('createEntry: warm-up from today\'s first work set, used weights and bodyweight', () => {
  const e = ex({ warmup: [{}, {}], weightStep: 5 });
  const past = [session('a', 1, [entry('x', [{ ...work(5), weight: 52, type: 'warmup' },
    { ...work(9), weight: 100 }, { ...work(9), weight: 77 }], { loadType: 'external' })])];
  const sets = L.createEntry(e, null, past).sets.filter((s) => s.type === 'warmup');
  assert.deepEqual(sets.map((s) => [s.weight, s.value]), [[52, 5], [77, 3]]);
  assert.deepEqual(sets.map((s) => s.suggestion), [{ weight: 52, value: 5 }, { weight: 77, value: 3 }]);

  const assisted = ex({ loadType: 'assisted', startWeight: 30, weightStep: 5, warmup: [{}] });
  const earlier = [session('b', 1, [], { bodyweight: 100 })];
  const first = (sessions, bodyweight) => L.createEntry(assisted, null, sessions, bodyweight).sets[0].weight;
  assert.equal(first([], null), 50);
  assert.equal(first(earlier, null), 60);
  assert.equal(first(earlier, 80), 50);
});

test('followWarmup: follows the working weight until a set is done or changed by hand', () => {
  const e = ex({ warmup: [{}, {}], startWeight: 100 });
  const item = L.createEntry(e, null, []);
  const loads = () => item.sets.slice(0, 2).map((s) => s.weight);
  const to = (weight) => {
    for (const set of item.sets.slice(2)) set.weight = weight;
    L.followWarmup(item, e, [], null);
    return loads();
  };
  assert.deepEqual(loads(), [50, 75]);
  assert.deepEqual(to(60), [30, 45]);
  item.sets[0].weight = 20;
  assert.deepEqual(to(80), [20, 45]);
  assert.deepEqual(item.sets[0].suggestion, { weight: 40, value: 5 });
  item.sets[0].weight = 40;
  item.sets[1].weight = 60;
  assert.deepEqual(to(40), [20, 30]);
  item.sets[0].done = true;
  assert.deepEqual(to(100), [20, 30]);
  // Without a suggestion (a workout started before) nothing moves.
  item.sets[0].done = false;
  item.sets[0].suggestion = null;
  assert.deepEqual(to(100), [20, 30]);
});

test('backupDue: after five workouts, after 30 days, or three without any backup', () => {
  const list = (days) => days.map((d) => {
    const s = session(`s${d}`, 1, []);
    const endedAt = new Date(Date.UTC(2030, 0, d, 18)).toISOString();
    return { ...s, startedAt: endedAt, endedAt };
  });
  const now = Date.parse('2030-02-20T12:00:00.000Z');
  const last = '2030-02-01T00:00:00.000Z';
  const due = (days, backup, snooze = null, at = now) => L.backupDue(list(days), backup, snooze, at);
  const feb = (...days) => days.map((d) => d + 31); // January has 31 days
  assert.equal(due([], null), 0);
  assert.equal(due([1, 2], null), 0);
  assert.equal(due([1, 2, 3], null), 3);
  assert.equal(due([1, 2, ...feb(2, 3, 4, 5)], last), 0);
  assert.equal(due([1, 2, ...feb(2, 3, 4, 5, 6)], last), 5);
  assert.equal(due(feb(2), last, null, Date.parse('2030-03-03T00:00:00.000Z')), 1);
  assert.equal(due(feb(2), last, null, Date.parse('2030-03-02T00:00:00.000Z')), 0);
  assert.equal(due([1], last, null, Date.parse('2030-12-01T00:00:00.000Z')), 0);
  assert.equal(due([1, 2, 3], null, '2030-02-21T00:00:00.000Z'), 0);
  assert.equal(due([1, 2, 3], null, '2030-02-19T00:00:00.000Z'), 3);
});

test('createSession and readyToIncrease with the demo plan', () => {
  const plan = demo();
  const s = L.createSession(plan, 'demo-kurz', [], { id: 'n', now: '2030-01-05T10:00:00.000Z', bodyweight: 70 });
  assert.equal(s.endedAt, null);
  assert.equal(s.bodyweight, 70);
  assert.deepEqual(s.blocks[0].slots[0].options, ['demo-kniebeuge', 'demo-beinpresse']);
  assert.equal(s.blocks[0].slots[0].entry.plannedSets, 2);
  assert.equal(s.blocks[1].slots.length, 2);
  assert.deepEqual(L.readyToIncrease(plan, 'demo-kurz', []), []);
  const top = (id) => entry(id, [work(20), work(20)], { plannedSets: 2 });
  // the alternative (leg press) is not a primary exercise
  const past = [session('p', 1, [top('demo-kniebeuge'), top('demo-beinpresse')])];
  assert.deepEqual(L.readyToIncrease(plan, 'demo-kurz', past), ['Kniebeuge']);
  assert.deepEqual(L.readyToIncrease(plan, 'nope', past), []);
});

test('demo plan is valid and exercises every feature', () => {
  const plan = demo();
  assert.ok(plan);
  const has = (f) => assert.ok(plan.exercises.some(f));
  for (const t of ['external', 'bodyweight', 'assisted']) has((e) => e.loadType === t);
  for (const p of ['classic', 'dynamic']) has((e) => e.progression === p);
  has((e) => e.weights);
  has((e) => e.weightStep);
  has((e) => e.warmup.length);
  has((e) => e.metric === 'seconds');
  const slots = plan.routines.flatMap((r) => r.blocks.flatMap((b) => b.slots));
  assert.ok(slots.some((s) => s.alternatives.length));
  assert.ok(slots.some((s) => s.setCount));
  assert.ok(plan.routines[0].blocks.some((b) => b.slots.length > 1));
});

test('finishSession strips undone sets and empty parts without mutating', () => {
  const s = session('a', 1, [entry('x', [work(8), work(9, false)]), entry('y', [work(8, false)])]);
  const done = L.finishSession(s, '2030-01-01T19:00:00.000Z');
  assert.equal(done.endedAt, '2030-01-01T19:00:00.000Z');
  assert.equal(done.blocks.length, 1);
  assert.equal(done.blocks[0].slots[0].entry.sets.length, 1);
  assert.equal(s.blocks.length, 2);
  assert.equal(s.blocks[0].slots[0].entry.sets.length, 2);
});

test('lastBodyweight, countDoneSets, remainingSeconds', () => {
  const list = [session('a', 1, [], { bodyweight: 70 }), session('c', 3, []), session('b', 2, [], { bodyweight: 71 })];
  assert.equal(L.lastBodyweight(list), 71);
  assert.equal(L.lastBodyweight([]), null);
  const s = session('a', 1, [entry('x', [{ ...work(5), type: 'warmup' }, work(8), work(9, false)])]);
  assert.deepEqual(L.countDoneSets(s), { done: 1, total: 2 });
  assert.equal(L.remainingSeconds(10001, 0), 11);
  assert.equal(L.remainingSeconds(10000, 0), 10);
  assert.equal(L.remainingSeconds(0, 5000), 0);
});

test('parse and format', () => {
  assert.equal(L.parseNumber('7,5'), 7.5);
  assert.equal(L.parseNumber(' 7.5 '), 7.5);
  assert.equal(L.parseNumber('0'), 0);
  for (const bad of ['', ' ', '-1', 'abc', '1,2,3', '1e3', 'Infinity', '7kg', null, 5, '9'.repeat(400)]) {
    assert.equal(L.parseNumber(bad), null, String(bad));
  }
  assert.equal(L.formatNumber(7.5), '7,5');
  assert.equal(L.formatNumber(10), '10');
  assert.equal(L.formatNumber(1.256), '1,26');
  assert.equal(L.formatNumber(1250), '1250');
  assert.equal(L.formatWeight('external', 10), '10 kg');
  assert.equal(L.formatWeight('assisted', 20), '\u221220 kg');
  for (const type of ['external', 'bodyweight', 'assisted']) assert.equal(L.formatWeight(type, 0), '-');
  assert.equal(L.formatWeight('bodyweight', 5), 'KG + 5 kg');
  const reps = { loadType: 'external', metric: 'reps' };
  assert.equal(L.formatSet(reps, { weight: 10, value: 11, rir: 1 }), '10 kg × 11 @ 1 RIR');
  assert.equal(L.formatSet(reps, { weight: 10, value: 11, rir: 2 }), '10 kg × 11 @ 2+ RIR');
  assert.equal(L.formatSet({ loadType: 'bodyweight', metric: 'seconds' }, { weight: 0, value: 45, rir: null }), '- × 45 s');
  assert.equal(L.formatClock(125), '2:05');
  assert.equal(L.formatClock(3725), '1:02:05');
  assert.equal(L.formatClock(0), '0:00');
});

test('createEntry: sets show last time\'s values and only offer the suggestion', () => {
  const exercise = {
    id: 'x', name: 'X', loadType: 'external', metric: 'reps', progression: 'classic', range: [8, 12], restSeconds: 60,
    startWeight: 20, weightStep: 5, weights: null, warmup: [], sets: [{}, {}, {}], note: '',
  };
  const past = (id, day, sets) => ({
    id, startedAt: `2030-01-0${day}T10:00:00.000Z`,
    blocks: [{ slots: [{ entry: { exerciseId: 'x', plannedSets: sets.length, note: '',
      sets: sets.map(([weight, value]) => ({ type: 'work', weight, value, rir: 1, done: true })) } }] }],
  });
  const shown = (sessions) => L.createEntry(exercise, null, sessions).sets.map((s) => [s.weight, s.value]);
  const offered = (sessions) => L.createEntry(exercise, null, sessions).sets.map((s) => [s.suggestion.weight, s.suggestion.value]);

  assert.deepEqual(shown([]), [[20, 8], [20, 8], [20, 8]]);
  const full = past('a', 1, [[30, 12], [30, 12], [30, 12]]);
  assert.deepEqual(shown([full]), [[30, 12], [30, 12], [30, 12]]);
  assert.deepEqual(offered([full]), [[35, 8], [35, 8], [35, 8]]);
  // A set missing last time falls back to the newest workout that had it, else to the last set done.
  const short = past('b', 2, [[35, 9]]);
  assert.deepEqual(shown([full, short]), [[35, 9], [30, 12], [30, 12]]);
  assert.deepEqual(shown([short]), [[35, 9], [35, 9], [35, 9]]);
});

test('estimateMinutes: sets, rests, warmups and setCount, rounded to 5', () => {
  const plan = {
    exercises: [
      ex({ id: 'a', restSeconds: 120, warmup: [{ weight: 1, reps: 5 }], sets: [{}, {}, {}] }),
      ex({ id: 'b', restSeconds: 60, metric: 'seconds', range: [30, 60], sets: [{}, {}] }),
    ],
    routines: [
      { id: 'long', blocks: [{ slots: [{ exerciseId: 'a', setCount: null }, { exerciseId: 'b', setCount: null }] }] },
      { id: 'short', blocks: [{ slots: [{ exerciseId: 'a', setCount: 1 }] }] },
    ],
  };
  // 180 + 60 + 3 * 165 + 2 * 120 = 975 s; 180 + 60 + 165 = 405 s
  assert.equal(L.estimateMinutes(plan, 'long'), 15);
  assert.equal(L.estimateMinutes(plan, 'short'), 5);
});

const item = (id, name) => ({ exercise: { id, name } });
const found = (...args) => L.searchExercises(...args).map((i) => i.exercise.id);

test('searchExercises: case, umlaut spelling, word parts in any order', () => {
  const items = [item('a', 'Rücken-Strecker'), item('b', 'Schräge Brustpresse'), item('c', 'Fuß heben')];
  assert.deepEqual(found(items, ''), ['a', 'b', 'c']);
  assert.deepEqual(found(items, 'RUECK'), ['a']);
  assert.deepEqual(found(items, 'presse  schraeg'), ['b']);
  assert.deepEqual(found(items, 'press Schrä'), ['b']);
  assert.deepEqual(found(items, 'fuss'), ['c']);
  assert.deepEqual(found(items, 'presse fuss'), []);
});

test('searchExercises: one per name, excluded ids stay out', () => {
  const items = [item('a', 'Rudern'), item('b', ' rudern '), item('c', 'Drücken')];
  assert.deepEqual(found(items, ''), ['a', 'c']);
  assert.deepEqual(found(items, '', ['a']), ['c']);
});

const freshSession = () => L.createSession(demo(), demo().routines[0].id, [], { id: 's1', now: '2030-01-01T10:00:00Z' });
const slots = (session) => session.blocks.flatMap((b) => b.slots);

test('appendExercise: a new block that a backup accepts, finished or running', () => {
  const session = freshSession();
  const before = session.blocks.length;
  const added = ex({ id: 'neu', name: 'Neu' });
  L.appendExercise(session, added, []);
  assert.equal(session.blocks.length, before + 1);
  const [slot] = session.blocks.at(-1).slots;
  assert.deepEqual([slot.options, slot.setCount, slot.entry.sets.length], [['neu'], null, 3]);

  const plan = withExercise(demo(), added);
  const backup = createBackup({ plan, sessions: [], active: { session } }, '2030-01-01T11:00:00Z');
  const running = validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(running.ok, true);
  assert.deepEqual(running.data.active.session, session);

  for (const set of slot.entry.sets) set.done = true;
  const done = L.finishSession(session, '2030-01-01T11:00:00Z');
  assert.equal(validateBackup({ ...backup, sessions: [done], active: null }).ok, true);
  // The next workout knows what was done.
  assert.equal(L.createEntry(added, null, [done]).sets[0].previous.value, 8);
});

test('removeWorkoutSlot: the slot goes, an empty block with it', () => {
  const session = { blocks: [{ slots: [{ n: 1 }, { n: 2 }] }, { slots: [{ n: 3 }] }] };
  L.removeWorkoutSlot(session, session.blocks[0].slots[0]);
  assert.deepEqual(slots(session).map((s) => s.n), [2, 3]);
  L.removeWorkoutSlot(session, session.blocks[1].slots[0]);
  assert.equal(session.blocks.length, 1);
});

test('isTouched: note, values, RIR and number of sets', () => {
  const fresh = L.createEntry(ex(), null, []);
  const touched = (edit) => {
    const entry = structuredClone(fresh);
    edit(entry);
    return L.isTouched(entry, fresh);
  };
  assert.equal(touched(() => {}), false);
  assert.equal(touched((e) => { e.note = 'x'; }), true);
  assert.equal(touched((e) => { e.sets[0].weight += 5; }), true);
  assert.equal(touched((e) => { e.sets[1].rir = 1; }), true);
  assert.equal(touched((e) => { e.sets.pop(); }), true);
});

const warmups = (entry) => entry.sets.filter((s) => s.type === 'warmup').map((s) => [s.weight, s.value]);

test('changeWarmup: follows the suggestion for the number, up to five, and back to none', () => {
  const exercise = ex({ startWeight: 100, weightStep: 10 });
  const entry = L.createEntry(exercise, null, []);
  const change = (direction) => L.changeWarmup(entry, direction, exercise, [], null);
  assert.equal(change(-1), false);
  assert.equal(change(1), true);
  assert.deepEqual(warmups(entry), [[60, 5]]);
  assert.equal(change(1), true);
  assert.deepEqual(warmups(entry), [[50, 5], [80, 3]]);
  assert.equal(entry.sets.at(-1).type, 'work');
  for (let i = 0; i < 3; i += 1) change(1);
  assert.equal(warmups(entry).length, 5);
  assert.equal(change(1), false);
  for (let i = 0; i < 5; i += 1) assert.equal(change(-1), true);
  assert.deepEqual(warmups(entry), []);
});

test('changeWarmup: done and hand-changed sets keep their values, done work sets block it', () => {
  const exercise = ex({ startWeight: 100, weightStep: 10, warmup: [{}, {}] });
  const entry = L.createEntry(exercise, null, []);
  entry.sets[0].done = true;
  entry.sets[1].weight = 70;
  assert.equal(L.changeWarmup(entry, 1, exercise, [], null), true);
  assert.deepEqual(warmups(entry).slice(0, 2), [[50, 5], [70, 3]]);
  assert.equal(warmups(entry).length, 3);
  // Only an open one can go.
  assert.equal(L.changeWarmup(entry, -1, exercise, [], null), true);
  assert.deepEqual(warmups(entry), [[50, 5], [70, 3]]);
  entry.sets.find((s) => s.type === 'work').done = true;
  assert.equal(L.changeWarmup(entry, 1, exercise, [], null), false);
  assert.equal(L.changeWarmup(entry, -1, exercise, [], null), false);
});
