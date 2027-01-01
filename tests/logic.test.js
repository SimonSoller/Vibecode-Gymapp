import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../logic.js';
import { targetRir } from '../progression.js';
import { lastBodyweight } from '../sessions.js';
import { createBackup, validateBackup, validatePlan } from '../formats.js';
import { withExercise } from '../plan.js';

const demo = () => validatePlan(JSON.parse(readFileSync(new URL('../demo-plan.json', import.meta.url)))).plan;

const ex = (o = {}) => ({
  id: 'x', name: 'X', loadType: 'external', metric: 'reps', progression: 'classic', range: [8, 12],
  restSeconds: 90, startWeight: 20, weightStep: 2.5, weights: null, warmup: [],
  sets: [{}, {}, {}], note: '', ...o,
});

const entry = (exerciseId, sets, o = {}) => ({ exerciseId, plannedSets: 3, note: '', sets, ...o });
const work = (value, done = true) => ({ type: 'work', weight: 20, value, rir: 1, done });
const session = (id, day, entries, o = {}) => ({
  id, startedAt: `2030-01-0${day}T18:00:00.000Z`, endedAt: null, bodyweight: null,
  blocks: entries.map((e) => ({ slots: [{ options: [e.exerciseId], setCount: null, entry: e }] })), ...o,
});

test('createEntry: warmups first, fixed target RIR, note carried over', () => {
  const e = ex({ warmup: [{}], note: 'Plan' });
  const fresh = L.createEntry(e, 2, []);
  assert.equal(fresh.plannedSets, 2);
  assert.equal(fresh.note, 'Plan');
  assert.deepEqual(fresh.sets.map((s, i) => [s.type, s.weight, s.value, targetRir(fresh, i), s.action, s.rir, s.done]), [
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
  const first = (sessions, bodyweight) => L.createEntry(assisted, null, sessions, { bodyweight }).sets[0].weight;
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
  assert.equal(lastBodyweight(list), 71);
  assert.equal(lastBodyweight([]), null);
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
  // Twelve reps are not yet enough for 35 kg: one more rep first.
  assert.deepEqual(offered([full]), [[30, 13], [30, 13], [30, 13]]);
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

test('the share of a rest that is left', () => {
  assert.equal(L.restShare(10000, 8000, 2000), 1);
  assert.equal(L.restShare(10000, 8000, 6000), 0.5);
  assert.equal(L.restShare(10000, 8000, 12000), 0);
  assert.equal(L.restShare(10000, 8000, 0), 1); // a clock set back
  assert.equal(L.restShare(10000, 0, 2000), 0); // stored without a total
});

test('marks of values set by hand stay out of finished sessions and backups', () => {
  const plan = validatePlan(JSON.parse(readFileSync(new URL('../demo-plan.json', import.meta.url), 'utf8'))).plan;
  const session = L.createSession(plan, plan.routines[0].id, [], { id: 'marked', now: '2030-01-01T10:00:00Z' });
  const set = session.blocks[0].slots[0].entry.sets.at(-1);
  Object.assign(set, { own: true, done: true });
  const backup = createBackup({ plan, sessions: [], active: { session } }, '2030-01-01T11:00:00Z');
  assert.doesNotMatch(JSON.stringify(backup), /"own"/);
  assert.doesNotMatch(JSON.stringify(L.finishSession(session, '2030-01-01T11:00:00Z')), /"own"/);
  assert.equal(set.own, true, 'the running workout keeps it');
});

// Work sets of exercise a take 45 + 120 s, holds of b 60 + 30 s, a warmup 60 s.
const timed = () => ({
  name: 'P',
  exercises: [
    ex({ id: 'a', restSeconds: 120, warmup: [{}], sets: [{}, {}] }),
    ex({ id: 'b', restSeconds: 30, metric: 'seconds', range: [30, 60], sets: [{}, {}] }),
  ],
  routines: [{ id: 'r', name: 'R', blocks: [
    { slots: [{ exerciseId: 'a', setCount: null, alternatives: [] }, { exerciseId: 'b', setCount: null, alternatives: [] }] },
  ] }],
});
const running = () => L.createSession(timed(), 'r', [], { id: 's', now: '2030-01-01T10:00:00.000Z' });
const entries = (s) => s.blocks[0].slots.map((slot) => slot.entry);

test('the time left at the start is the estimate of the routine before rounding, in a superset too', () => {
  const [a, b] = entries(running());
  assert.equal(L.entrySeconds(a), 60 + 2 * 165);
  assert.equal(L.entrySeconds(b), 2 * 90);
  assert.equal(L.workoutSecondsLeft(running()), 180 + 390 + 180);
  assert.equal(L.workoutSecondsLeft(running()), L.routineSeconds(timed(), 'r'));
  assert.equal(L.estimateMinutes(timed(), 'r'), 15);
  const plan = demo();
  for (const { id } of plan.routines) {
    const session = L.createSession(plan, id, [], { id: 's', now: '2030-01-01T10:00:00.000Z' });
    assert.equal(L.workoutSecondsLeft(session), L.routineSeconds(plan, id), id);
  }
});

test('entrySeconds: done sets are gone; a warmup left out holds no exercise open', () => {
  const [a] = entries(running());
  a.sets[1].done = true;
  assert.equal(L.entrySeconds(a), 60 + 165, 'the open warmup still counts beside an open work set');
  a.sets[2].done = true;
  assert.equal(L.entrySeconds(a), 0);
});

test('workoutSecondsLeft: the time since the last tick comes off, at most the next set', () => {
  const session = running();
  const [a, b] = entries(session);
  const warmup = { b: 0, s: 0, i: 0 };
  // Before the first tick the general warmup and the first set can pass.
  assert.equal(L.workoutSecondsLeft(session, 100, warmup), 750 - 100);
  assert.equal(L.workoutSecondsLeft(session, 9999, warmup), 750 - 240);
  assert.equal(L.workoutSecondsLeft(session, -5, warmup), 750);
  a.sets[0].done = true; // also a warmup ends the general warmup
  assert.equal(L.workoutSecondsLeft(session, 0, { b: 0, s: 1, i: 0 }), 330 + 180);
  assert.equal(L.workoutSecondsLeft(session, 50, { b: 0, s: 1, i: 0 }), 510 - 50);
  assert.equal(L.workoutSecondsLeft(session, 9999, { b: 0, s: 1, i: 0 }), 510 - 90, 'a hold');
  assert.equal(L.workoutSecondsLeft(session, 9999, { b: 0, s: 0, i: 1 }), 510 - 165);
  assert.equal(L.workoutSecondsLeft(session, 9999), 510, 'without a next set nothing passes');
  for (const set of [a.sets[1], a.sets[2], b.sets[0], b.sets[1]]) set.done = true;
  assert.equal(L.workoutSecondsLeft(session, 10), 0);
});

test('asksRir: from the third tick on, once the first two done work sets have a RIR', () => {
  const set = (rir, done = true, type = 'work') => ({ type, weight: 20, value: 8, rir, done });
  const running = (...exercises) => ({ session: session('s', 1, exercises.map((sets) => entry('x', sets))) });
  const third = set(null);
  assert.equal(L.asksRir(running([third]), third), false, 'none before');
  assert.equal(L.asksRir(running([set(1), third]), third), false, 'one before');
  assert.equal(L.asksRir(running([set(1), set(0), third]), third), true);
  assert.equal(L.asksRir(running([set(1), set(null), third]), third), false, 'the second without one');
  assert.equal(L.asksRir(running([set(1), set(0, false), third]), third), false, 'not done');
  assert.equal(L.asksRir(running([set(1), set(2), third, set(null)]), set(null)), true, 'only the first two count');
  // The set just ticked is not one of the two, even with its RIR entered before.
  const entered = set(2);
  assert.equal(L.asksRir(running([set(1), entered]), entered), false);
  assert.equal(L.asksRir(running([set(null, true, 'warmup'), set(1), set(null, false, 'warmup'), set(0), third]), third), true,
    'warm-ups do not count');
  // Further down first: the order is that of the workout, not of the ticks.
  assert.equal(L.asksRir(running([third], [set(1), set(1)]), third), true);
  assert.equal(L.asksRir(running([set(null), third], [set(1), set(1)]), third), false, 'an earlier one without');
  // A superset goes round by round: the first of each exercise, then the second of each.
  const superset = (a, b) => ({ session: session('s', 1, [], { blocks: [{ slots: [a, b].map((sets) => ({ entry: entry('x', sets) })) }] }) });
  assert.equal(L.asksRir(superset([set(1), set(null)], [set(0), third]), third), true);
  assert.equal(L.asksRir(superset([set(1), set(0)], [set(null), third]), third), false);
  // Once it has asked, it goes on.
  assert.equal(L.asksRir({ ...running([third]), askRir: true }, third), true);
});

test('a backup holds the running workout without the flag for the RIR', () => {
  const file = createBackup({ plan: null, sessions: [], active: { session: session('s', 1, []), askRir: true } }, 'x');
  assert.deepEqual(Object.keys(file.active), ['session']);
});

test('readNumber: a value within the limits or what is wrong with it', () => {
  const limits = { min: 0.01, max: 500, whole: false };
  assert.deepEqual(L.readNumber(' 1,75 ', limits), { value: 1.75 });
  for (const text of ['', '0', '501', 'x']) {
    assert.deepEqual(L.readNumber(text, limits), { error: 'Bitte eine Zahl von 0,01 bis 500 eingeben.' }, text);
  }
  assert.deepEqual(L.readNumber('1,5', { min: 1, max: 9 }), { error: 'Bitte eine ganze Zahl von 1 bis 9 eingeben.' });
});

test('resuggest: open suggestions follow the exercise, values and done sets stay, and it can be undone', () => {
  const e = ex();
  const done = { type: 'work', weight: 100, value: 12, rir: null, done: true };
  const before = session('a', 1, [entry('x', [done, done, done])]);
  const running = L.createEntry(e, null, [before], { now: '2030-01-03T18:00:00.000Z' });
  running.sets[0].done = true;
  running.sets[2].value = 5;
  const sets = structuredClone(running.sets);
  const undo = L.resuggest([running], { ...e, weightStep: 5 }, [before], { startedAt: '2030-01-03T18:00:00.000Z' });
  assert.deepEqual(running.sets.map((s) => s.suggestion.weight), [102.5, 105, 105]);
  assert.deepEqual(running.sets.map((s) => [s.weight, s.value]), sets.map((s) => [s.weight, s.value]));
  undo();
  assert.deepEqual(running.sets, sets);
});

test('forgottenFinish: asks only once the last tick is more than 20 minutes ago', () => {
  const start = '2030-01-01T23:30:00.000Z';
  const tick = '2030-01-02T00:28:00.000Z'; // over midnight
  const at = (minutes) => Date.parse(tick) + minutes * 60000;
  assert.equal(L.forgottenFinish(start, tick, at(20)), null);
  assert.deepEqual(L.forgottenFinish(start, tick, at(134)), {
    lastSet: { endedAt: tick, minutes: 58 },
    now: { endedAt: '2030-01-02T02:42:00.000Z', minutes: 192 },
  });
  assert.ok(L.forgottenFinish(start, tick, at(20) + 1));
  // Nothing saved (an older running workout) or a changed clock: nothing to ask.
  assert.equal(L.forgottenFinish(start, undefined, at(60)), null);
  assert.equal(L.forgottenFinish(start, '2030-01-01T23:00:00.000Z', at(60)), null);
  assert.equal(L.forgottenFinish(start, '2030-01-03T00:00:00.000Z', at(60)), null);
  // A minute at least.
  assert.deepEqual(L.forgottenFinish(start, start, Date.parse(start) + 3600000).lastSet,
    { endedAt: '2030-01-01T23:31:00.000Z', minutes: 1 });
});

test('formatDuration: hours from an hour on', () => {
  const text = (n) => L.formatDuration(n).replaceAll('\u00a0', ' ');
  assert.deepEqual([1, 58, 60, 192, 1440].map(text), ['1 Min.', '58 Min.', '1 Std.', '3 Std. 12 Min.', '24 Std.']);
});

test('backupDue: counts a training the last backup lacks although it ended before it', () => {
  const s = { ...session('late', 1, []), endedAt: '2030-01-01T19:00:00.000Z' };
  const last = '2030-01-01T20:00:00.000Z';
  const now = Date.parse('2030-03-01T00:00:00.000Z');
  assert.equal(L.backupDue([s], last, null, now), 0);
  assert.equal(L.backupDue([s], last, null, now, ['late']), 1);
});
