import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntry } from '../logic.js';
import * as P from '../progression.js';
import { DAY } from '../sessions.js';

const NOW = '2030-03-01T10:00:00.000Z';
const ago = (days) => new Date(Date.parse(NOW) - days * DAY).toISOString();

const ex = (o = {}) => ({
  id: 'x', name: 'X', loadType: 'external', metric: 'reps', progression: 'classic', range: [8, 12],
  restSeconds: 90, startWeight: 20, weightStep: 2.5, weights: null, warmup: [],
  sets: [{}, {}, {}], note: '', ...o,
});
/** history item from [weight, value, rir] triples, done `days` before NOW */
const h = (triples, days = 3) => ({
  sessionId: `s${days}`, startedAt: ago(days), plannedSets: triples.length,
  sets: triples.map(([weight, value, rir = null]) => ({ weight, value, rir })),
});
const same = (weight, value, rir = null) => Array(3).fill([weight, value, rir]);
const brief = (list) => list.map((s) => [s.weight, s.value, s.action]);
const suggest = (o, history, options) => brief(P.suggestSets(ex(o), history, { now: NOW, ...options }));
const all = (weight, value, action) => Array(3).fill([weight, value, action]);

test('nextWeight: step, direction, assisted, floor at 0, float noise', () => {
  assert.equal(P.nextWeight(ex(), 20, 1), 22.5);
  assert.equal(P.nextWeight(ex(), 20, -1), 17.5);
  assert.equal(P.nextWeight(ex({ loadType: 'assisted', weightStep: 5 }), 20, 1), 15);
  assert.equal(P.nextWeight(ex({ loadType: 'assisted', weightStep: 5 }), 20, -1), 25);
  assert.equal(P.nextWeight(ex({ loadType: 'assisted', weightStep: 5 }), 3, 1), 0);
  assert.equal(P.nextWeight(ex(), 0, -1), 0);
  assert.equal(P.nextWeight(ex({ weightStep: 1.25 }), 6.25, 1), 7.5);
  assert.equal(P.nextWeight(ex({ weightStep: 0.1 }), 0.2, 1), 0.3);
  assert.equal(P.nextWeight(ex({ weightStep: null }), 20, 1), 20);
});

test('nextWeight: list wins, strictly beyond, stops at the ends', () => {
  const list = ex({ weights: [10, 12.5, 20] });
  assert.equal(P.nextWeight(list, 12.5, 1), 20);
  assert.equal(P.nextWeight(list, 11, 1), 12.5);
  assert.equal(P.nextWeight(list, 11, -1), 10);
  assert.equal(P.nextWeight(list, 20, 1), 20);
  assert.equal(P.nextWeight(list, 10, -1), 10);
  assert.equal(P.nextWeight(ex({ loadType: 'assisted', weights: [10, 12.5, 20] }), 20, 1), 12.5);
});

test('getHistory: newest first regardless of input order, only done work sets', () => {
  const work = (value, done = true, type = 'work') => ({ type, weight: 20, value, rir: 1, done });
  const session = (id, day, exerciseId, sets) => ({
    id, startedAt: `2030-01-0${day}T18:00:00.000Z`,
    blocks: [{ slots: [{ entry: { exerciseId, plannedSets: 3, sets } }] }],
  });
  const a = session('a', 1, 'x', [work(8)]);
  const b = session('b', 2, 'x', [work(5, true, 'warmup'), work(9), work(10, false)]);
  const c = session('c', 3, 'x', [work(11, false)]);
  const expected = P.getHistory([a, b, c], 'x');
  assert.deepEqual(expected.map((e) => [e.sessionId, e.sets.map((s) => s.value)]), [['b', [9]], ['a', [8]]]);
  for (const order of [[c, a, b], [b, c, a], [c, b, a]]) assert.deepEqual(P.getHistory(order, 'x'), expected);
});

test('no history: start weight, lower end, shortened set count', () => {
  assert.deepEqual(P.suggestSets(ex(), [], { setCount: 2 }),
    Array(2).fill({ weight: 20, value: 8, action: 'start', previous: null }));
  assert.equal(P.suggestSets(ex(), []).length, 3);
  assert.equal(P.suggestSets(ex(), [], { setCount: 9 }).length, 3);
});

test('each set aims one step beyond itself: rir 2 adds two, otherwise one, capped at the next end', () => {
  const history = [h([[20, 9, 2], [20, 9, 0], [20, 11, 2]])];
  for (const progression of ['classic', 'dynamic']) {
    assert.deepEqual(suggest({ progression }, history),
      [[20, 11, 'more-reps'], [20, 10, 'plus-one'], [20, 12, 'more-reps']]);
  }
  // Below the range: towards its lower end, not beyond.
  assert.deepEqual(suggest({}, [h([[20, 8], [20, 5, 2], [20, 7, 2]])]),
    [[20, 9, 'plus-one'], [20, 7, 'more-reps'], [20, 8, 'more-reps']]);
  assert.deepEqual(suggest({ metric: 'seconds', range: [30, 60] }, [h([[0, 40, 2], [0, 40, 1], [0, 58, 0]])]),
    [[0, 50, 'more-reps'], [0, 45, 'plus-one'], [0, 60, 'plus-one']]);
});

test('previous is set i of the newest entry; a set it lacks comes from an older one, else its last', () => {
  const o = { progression: 'dynamic' };
  assert.deepEqual(suggest(o, [h([[25, 9]]), h([[20, 9], [15, 9]], 7)]),
    [[25, 10, 'plus-one'], [15, 10, 'plus-one'], [25, 10, 'plus-one']]);
  const out = P.suggestSets(ex(o), [h([[20, 9, 0]]), h([[20, 9], [20, 8]], 7)]);
  assert.deepEqual(out.map((s) => s.previous), [{ weight: 20, value: 9, rir: 0 }, null, null]);
});

test('raise: the target is what is realistic at the new weight, within the range', () => {
  // 60 × 12 is as strong as 62.5 × 10.
  assert.deepEqual(suggest({}, [h(same(60, 12))]), all(62.5, 10, 'increase'));
  // Reps left in reserve count.
  assert.deepEqual(suggest({}, [h(same(60, 12, 2))]), all(62.5, 12, 'increase'));
});

test('raise: up to three steps while the set would stay above the range', () => {
  const o = { progression: 'dynamic', weightStep: 1 };
  assert.deepEqual(suggest(o, [h([[20, 20]])])[0], [23, 12, 'increase']);
  assert.deepEqual(suggest({ ...o, weightStep: 5 }, [h([[40, 20]])])[0], [50, 10, 'increase']);
});

test('raise: more reps first while the lower end is out of reach, up to five beyond the range', () => {
  const o = { range: [10, 15], weightStep: 5 };
  assert.deepEqual(suggest(o, [h(same(15, 15))]), all(15, 16, 'reps-first'));
  assert.deepEqual(suggest(o, [h(same(15, 15, 2))]), all(15, 17, 'reps-first'));
  assert.deepEqual(suggest(o, [h(same(15, 19))]), all(15, 20, 'reps-first'));
  // Five beyond: the step is taken although only seven reps are to be expected.
  assert.deepEqual(suggest(o, [h(same(15, 20))]), all(20, 7, 'increase'));
});

test('raise: a narrow range gets three reps of tolerance, and the target stays in the range', () => {
  assert.deepEqual(suggest({ range: [5, 5] }, [h(same(100, 5))]), all(102.5, 5, 'increase'));
  assert.deepEqual(suggest({ range: [5, 5], weightStep: 10 }, [h(same(100, 5))]), all(100, 6, 'reps-first'));
});

test('raise: weight lists, assistance, load 0', () => {
  const list = { progression: 'dynamic', weights: [10, 12.5, 15, 20] };
  assert.deepEqual(suggest(list, [h([[10, 16, 2], [15, 12]])], { setCount: 2 }),
    [[12.5, 8, 'increase'], [15, 13, 'reps-first']]);
  const assisted = { progression: 'dynamic', loadType: 'assisted', weightStep: 5 };
  // 75 kg are assumed: 55 kg moved become 60 kg.
  assert.deepEqual(suggest(assisted, [h([[20, 12, 1]])])[0], [15, 9, 'increase']);
  assert.deepEqual(suggest(assisted, [h([[20, 10]])])[0], [20, 11, 'plus-one']);
  assert.deepEqual(suggest(assisted, [h([[0, 12]])])[0], [0, 12, 'hold']);
  assert.deepEqual(suggest({}, [h(same(0, 12))]), all(0, 13, 'reps-first'));
});

test('the bodyweight decides how big a step is', () => {
  const o = { loadType: 'bodyweight', weightStep: 10 };
  const history = [h(same(0, 12))];
  assert.deepEqual(suggest(o, history, { bodyweight: 40 }), all(0, 13, 'reps-first'));
  assert.deepEqual(suggest(o, history, { bodyweight: 150 }), all(10, 9, 'increase'));
  assert.deepEqual(suggest(o, history), suggest(o, history, { bodyweight: P.ASSUMED_BODYWEIGHT }));
});

test('no heavier step: hold at the top, without counting back', () => {
  for (const progression of ['classic', 'dynamic']) {
    assert.deepEqual(suggest({ progression, weights: [20, 30] }, [h(same(30, 12))]), all(30, 12, 'hold'));
  }
  assert.deepEqual(suggest({ loadType: 'bodyweight', weightStep: null }, [h([[0, 15], [0, 12], [0, 9]])]),
    [[0, 15, 'hold'], [0, 12, 'hold'], [0, 10, 'plus-one']]);
});

test('seconds: one step from the lower end, never more reps first', () => {
  const o = { metric: 'seconds', range: [30, 60], loadType: 'bodyweight' };
  assert.deepEqual(suggest(o, [h(same(0, 60))]), all(2.5, 30, 'increase'));
  assert.deepEqual(suggest(o, [h([[0, 60], [0, 60], [0, 45]])]),
    [[0, 60, 'hold'], [0, 60, 'hold'], [0, 50, 'plus-one']]);
  assert.deepEqual(suggest(o, [h([[0, 70], [0, 60], [0, 45]])])[0], [2.5, 30, 'increase']);
});

test('classic: all sets go up together if the others can follow', () => {
  assert.deepEqual(suggest({}, [h([[60, 12], [60, 10], [60, 10]])]),
    [[62.5, 10, 'increase'], [62.5, 8, 'increase'], [62.5, 8, 'increase']]);
  // Fewer sets than planned last time: the last one stands in.
  assert.deepEqual(suggest({}, [h([[20, 12, 1], [20, 12, 1]])]), all(22.5, 8, 'increase'));
});

test('classic: if they cannot follow, the first holds and the others catch up', () => {
  assert.deepEqual(suggest({}, [h([[60, 12], [60, 10], [60, 8]])]),
    [[60, 12, 'hold'], [60, 11, 'plus-one'], [60, 9, 'plus-one']]);
});

test('classic: a set above the range goes up alone, a lighter back set catches up with the first', () => {
  assert.deepEqual(suggest({}, [h([[60, 15], [60, 7], [60, 4]])]),
    [[65, 11, 'increase'], [60, 8, 'plus-one'], [60, 5, 'plus-one']]);
  assert.deepEqual(suggest({}, [h([[62.5, 10], [60, 12], [60, 12]])]),
    [[62.5, 11, 'plus-one'], [62.5, 10, 'increase'], [62.5, 10, 'increase']]);
});

test('dynamic: each set on its own', () => {
  assert.deepEqual(suggest({ progression: 'dynamic' }, [h([[60, 12], [60, 12], [60, 9]])]),
    [[62.5, 10, 'increase'], [62.5, 10, 'increase'], [60, 10, 'plus-one']]);
});

test('lighter only if the first work set was below the range twice with the same weight', () => {
  const fail = [[60, 6], [60, 5], [60, 5]];
  for (const progression of ['classic', 'dynamic']) {
    assert.deepEqual(suggest({ progression }, [h(fail), h(fail, 7)]),
      [[55, 9, 'decrease'], [55, 8, 'decrease'], [55, 8, 'decrease']]);
  }
  const action = (history) => suggest({}, history)[0][2];
  assert.equal(action([h(fail)]), 'plus-one');
  assert.equal(action([h(fail), h([[62.5, 6]], 7)]), 'plus-one');
  assert.equal(action([h(fail), h([[60, 8]], 7), h(fail, 14)]), 'plus-one');
  // Back sets may stay below the range.
  const back = [[60, 10], [60, 6], [60, 5]];
  assert.deepEqual(suggest({}, [h(back), h(back, 7)]),
    [[60, 11, 'plus-one'], [60, 7, 'plus-one'], [60, 6, 'plus-one']]);
});

test('lighter: at most three steps; a lighter set keeps its weight; assistance goes up', () => {
  const twice = (o, sets) => suggest(o, [h(sets), h(sets, 7)]);
  assert.deepEqual(twice({}, same(100, 1)), all(92.5, 3, 'decrease'));
  // A set as light already takes its own next step.
  assert.deepEqual(twice({}, [[60, 6], [50, 9]]),
    [[55, 9, 'decrease'], [50, 10, 'plus-one'], [50, 10, 'plus-one']]);
  assert.deepEqual(twice({}, [[60, 6], [55, 9]])[1], [55, 10, 'plus-one']);
  assert.deepEqual(twice({ loadType: 'assisted', weightStep: 5 }, same(20, 6)).map(([weight]) => weight), [25, 25, 25]);
  assert.deepEqual(twice({ metric: 'seconds', range: [30, 60] }, same(10, 20)), all(7.5, 30, 'decrease'));
});

test('lighter: without a step, or with nothing left to lift, the sets go on as usual', () => {
  const twice = (o, sets) => suggest(o, [h(sets), h(sets, 7)]);
  assert.deepEqual(twice({ weightStep: 10 }, same(10, 3)), all(10, 4, 'plus-one'));
  assert.deepEqual(twice({ weightStep: null }, same(20, 3)), all(20, 4, 'plus-one'));
});

test('after more than 28 days the last time is repeated', () => {
  const at = (days) => suggest({}, [h(same(60, 12), days)]);
  assert.deepEqual(at(28), all(62.5, 10, 'increase'));
  assert.deepEqual(at(28.001), all(60, 12, 'after-break'));
  assert.deepEqual(at(29), all(60, 12, 'after-break'));
  assert.deepEqual(at(55.999), all(60, 12, 'after-break'));
  // Also instead of going lighter.
  assert.equal(suggest({}, [h(same(60, 5), 30), h(same(60, 5), 37)])[0][2], 'after-break');
});

test('from 56 days on about 10 % less load', () => {
  const later = (o, sets) => suggest(o, [h(sets, 56)]);
  assert.deepEqual(later({}, [[60, 12], [60, 10], [60, 8]]),
    [[55, 11, 'after-long-break'], [55, 9, 'after-long-break'], [55, 7, 'after-long-break']]);
  assert.deepEqual(later({ loadType: 'assisted', weightStep: 5 }, [[20, 10], [20, 8], [20, 6]]).map(([w, v]) => [w, v]),
    [[25, 9], [25, 7], [25, 5]]);
  // Nothing to take away: fewer reps.
  assert.deepEqual(later({ loadType: 'bodyweight', weightStep: null }, same(0, 10)), all(0, 6, 'after-long-break'));
  assert.deepEqual(later({}, same(2.5, 10)), all(2.5, 6, 'after-long-break'));
  assert.deepEqual(later({}, same(0, 10)), all(0, 10, 'after-long-break'));
  assert.deepEqual(later({ metric: 'seconds', range: [30, 60] }, [[0, 60], [0, 40], [0, 5]]),
    [[0, 55, 'after-long-break'], [0, 35, 'after-long-break'], [0, 5, 'after-long-break']]);
});

// ---------- During the workout ----------

/** Today's work sets from [weight, value, rir] triples; `done` of them are checked. */
const today = (done, triples) => triples.map(([weight, value, rir = null], i) => ({ weight, value, rir, done: i < done }));
const lastTime = [h([[60, 10], [60, 9], [60, 8]])];
function adapt(o, history, sets) {
  const base = P.suggestSets(ex(o), history, { now: NOW }).map(({ weight, value, action }) => ({ weight, value, action }));
  return { base, next: P.adaptSets(ex(o), history, sets, base) };
}
const open = [[60, 9], [60, 8]];

test('adapt: the later sets follow if today is more than 5 % better or worse than last time', () => {
  const changedBy = (first) => {
    const { base, next } = adapt({}, lastTime, today(1, [first, ...open]));
    return next === base ? null : brief(next);
  };
  assert.equal(changedBy([60, 10]), null);
  assert.equal(changedBy([63, 10]), null, 'exactly 5 % more');
  assert.equal(changedBy([57, 10]), null, 'exactly 5 % less');
  assert.notEqual(changedBy([63.5, 10]), null);
  assert.notEqual(changedBy([56.5, 10]), null);
  assert.deepEqual(changedBy([60, 14]), [[60, 11, 'plus-one'], [60, 12, 'adapted'], [60, 11, 'adapted']]);
  assert.deepEqual(changedBy([60, 6]), [[60, 11, 'plus-one'], [55, 8, 'adapted'], [55, 7, 'adapted']]);
});

test('adapt: the first time, the other sets get a computed weight', () => {
  const blank = [[0, 8], [0, 8]];
  const after = (first) => brief(adapt({ startWeight: 0 }, [], today(1, [first, ...blank])).next).slice(1);
  assert.deepEqual(after([20, 20]), Array(2).fill([25, 10, 'adapted']));
  assert.deepEqual(after([20, 10, 1]), Array(2).fill([20, 11, 'adapted']));
  assert.deepEqual(after([40, 4, 0]), Array(2).fill([35, 8, 'adapted']));
});

test('adapt: nothing to go by', () => {
  const unchanged = (o, history, sets) => {
    const { base, next } = adapt(o, history, sets);
    assert.equal(next, base);
  };
  unchanged({}, lastTime, today(0, [[60, 6], ...open]));
  unchanged({}, lastTime, today(1, [[60, 0], ...open]));
  unchanged({}, lastTime, today(1, [[0, 10], ...open]));
  unchanged({ metric: 'seconds', range: [30, 60] }, [], today(1, [[20, 60], [20, 30], [20, 30]]));
});

test('adapt: last time without any load counts as no last time', () => {
  const none = [h(same(0, 10))];
  assert.deepEqual(brief(adapt({}, none, today(1, [[20, 10], [0, 10], [0, 10]])).next).slice(1),
    Array(2).fill([20, 10, 'adapted']));
  // Also for a single later set.
  const one = [h([[20, 10], [0, 10], [20, 10]])];
  assert.deepEqual(brief(adapt({}, one, today(1, [[20, 6], [0, 10], [20, 10]])).next)[1], [20, 6, 'adapted']);
});

test('adapt: rising sets stay rising', () => {
  const rising = [h([[40, 10], [50, 10], [60, 10]])];
  const { next } = adapt({}, rising, today(1, [[35, 10], [50, 10], [60, 10]]));
  assert.deepEqual(brief(next).slice(1), [[45, 8, 'adapted'], [55, 8, 'adapted']]);
});

test('adapt: only the sets after the last done one', () => {
  const sets = today(0, [[60, 9], [60, 6], [60, 8]]);
  sets[1].done = true;
  const { base, next } = adapt({}, lastTime, sets);
  assert.equal(next[0], base[0]);
  assert.equal(next[1], base[1]);
  assert.equal(next[2].action, 'adapted');
});

// ---------- A running entry ----------

const past = (sets, days = 3, bodyweight = null) => [{
  id: 'p', startedAt: ago(days), bodyweight,
  blocks: [{ slots: [{ entry: { exerciseId: 'x', plannedSets: sets.length, note: '',
    sets: sets.map(([weight, value]) => ({ type: 'work', weight, value, rir: null, done: true })) } }] }],
}];
const running = (o, sessions, bodyweight = null) => {
  const exercise = ex(o);
  const entry = createEntry(exercise, null, sessions, { now: NOW, bodyweight });
  const update = () => P.updateSuggestions(entry, exercise, sessions, { startedAt: NOW, bodyweight });
  return { entry, update };
};
const offered = (entry) => entry.sets.map((s) => s.suggestion && [s.suggestion.weight, s.suggestion.value, s.action]);
const entered = (entry) => entry.sets.map((s) => [s.weight, s.value, s.rir]);

test('updateSuggestions: only suggestions change, and undoing or editing starts over', () => {
  const { entry, update } = running({}, past([[60, 10], [60, 9], [60, 8]]));
  const before = offered(entry);
  Object.assign(entry.sets[1], { value: 7, weight: 57.5 });
  Object.assign(entry.sets[0], { value: 6, done: true });
  const typed = entered(entry);
  update();
  assert.deepEqual(offered(entry), [before[0], [55, 8, 'adapted'], [55, 7, 'adapted']]);
  assert.deepEqual(entered(entry), typed);
  entry.sets[0].value = 14;
  update();
  assert.deepEqual(offered(entry), [before[0], [60, 12, 'adapted'], [60, 11, 'adapted']]);
  // RIR counts: 6 and 2 in reserve are less far off.
  Object.assign(entry.sets[0], { value: 8, rir: 2 });
  update();
  assert.deepEqual(offered(entry), before);
  Object.assign(entry.sets[0], { done: false, value: 6, rir: null });
  update();
  assert.deepEqual(offered(entry), before);
});

test('updateSuggestions: sets added by hand stay without, removed ones change nothing', () => {
  const { entry, update } = running({}, past([[60, 10], [60, 9], [60, 8]]));
  entry.sets.pop();
  entry.sets.push({ type: 'work', weight: 60, value: 8, rir: null, done: false, action: null, suggestion: null });
  entry.sets[0].done = true;
  entry.sets[0].value = 6;
  update();
  assert.deepEqual(offered(entry).slice(1), [[55, 8, 'adapted'], null]);
  assert.equal(entry.sets[2].action, null);
});

test('updateSuggestions: the workout start tells the break, the last known bodyweight counts', () => {
  const after = running({}, past([[60, 12], [60, 12], [60, 12]], 40));
  after.update();
  assert.deepEqual(offered(after.entry), all(60, 12, 'after-break'));
  const o = { loadType: 'bodyweight', weightStep: 10 };
  const known = running(o, past([[0, 12], [0, 12], [0, 12]], 3, 150));
  known.update();
  assert.deepEqual(offered(known.entry), all(10, 9, 'increase'));
});

test('updateSuggestions: an unknown exercise keeps what it has', () => {
  const { entry } = running({}, []);
  const copy = structuredClone(entry);
  P.updateSuggestions(entry, null, [], { startedAt: NOW, bodyweight: null });
  assert.deepEqual(entry, copy);
});

test('targetRir: 0 in the last work set, 0–1 before, none for warm-ups', () => {
  const entry = { sets: [{ type: 'warmup' }, { type: 'work' }, { type: 'work' }] };
  assert.deepEqual([0, 1, 2].map((i) => P.targetRir(entry, i)), [null, '0–1', '0']);
});
