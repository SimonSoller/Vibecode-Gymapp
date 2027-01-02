import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as P from '../plan.js';
import { validatePlan } from '../formats.js';
import { createSession, estimateMinutes, finishSession, readyToIncrease } from '../logic.js';

function freeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return value && typeof value === 'object' ? Object.freeze(value) : value;
}

const demo = () => freeze(validatePlan(JSON.parse(readFileSync(new URL('../demo-plan.json', import.meta.url)))).plan);
const make = (name, o = {}, known = []) => P.newExercise({ name, ...o }, known);

/** Checks that the plan is in the form validatePlan returns. */
function valid(plan) {
  const result = validatePlan(plan);
  assert.deepEqual(result.errors, undefined);
  assert.deepEqual(result.plan, plan);
  return freeze(plan);
}

// A plan with exercises a–d and one routine of blocks [a], [b].
function base() {
  const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((n) => make(n));
  let plan = P.createPlan(a);
  for (const e of [b, c, d]) plan = P.withExercise(plan, e);
  return valid(P.addSlot(plan, 'training', 'b'));
}
const shape = (plan, r = 0) => plan.routines[r].blocks.map((b) => b.slots.map((s) => [s.exerciseId, ...s.alternatives].join('|')));

const entry = (id, o = {}, sets = [[20, 10]]) => ({
  exerciseId: id, exerciseName: id.toUpperCase(), loadType: 'external', metric: 'reps', range: [8, 12],
  restSeconds: 90, plannedSets: 3, note: '',
  sets: sets.map(([weight, value, done = true, type = 'work']) => ({ type, weight, value, rir: 1, done })),
  ...o,
});
const session = (day, entries, endedAt = 'end') => ({
  id: `s${day}`, startedAt: `2030-01-${String(day).padStart(2, '0')}T10:00:00Z`,
  endedAt: endedAt && `2030-01-${String(day).padStart(2, '0')}T11:00:00Z`,
  bodyweight: null, blocks: entries.map((e) => ({ slots: [{ options: [e.exerciseId], setCount: null, entry: e }] })),
});

test('newExercise: defaults and refusals', () => {
  assert.deepEqual(make('  Schräg  Bankdrücken ', { loadType: undefined }), {
    id: 'schraeg-bankdruecken', name: 'Schräg Bankdrücken', loadType: 'external', metric: 'reps', progression: 'dynamic',
    range: [8, 12], restSeconds: 120, startWeight: 0, weightStep: 2.5, weights: null, warmup: [],
    sets: [{}, {}, {}], note: '',
  });
  assert.deepEqual(make('Plank', { metric: 'seconds', loadType: 'bodyweight' }).range, [30, 60]);
  assert.equal(make('   '), null);
  assert.equal(make('x'.repeat(101)), null);
  assert.equal(make('X', { loadType: 'magic' }), null);
  assert.equal(make('X', { metric: 'metres' }), null);
});

test('newExercise: ids are readable, unique, never reserved, also without latin letters', () => {
  assert.equal(make('Übergroße Öfen à gogo').id, 'uebergrosse-oefen-a-gogo');
  assert.equal(make('constructor').id, 'constructor-2');
  assert.equal(make('Prototype').id, 'prototype-2');
  assert.equal(make('__proto__').id, 'proto');
  assert.equal(make('Жим 🏋').id, 'uebung');
  const plan = P.createPlan(make('Curl'));
  const known = P.library(plan, [session(1, [entry('curl-2'), entry('uebung')])]);
  assert.equal(make('Curl', {}, known).id, 'curl-3');
  assert.equal(make('!!!', {}, known).id, 'uebung-2');
  const long = make('a'.repeat(100));
  assert.equal(long.id.length, 64);
  const second = make('a'.repeat(100), {}, [{ exercise: long }]);
  assert.equal(second.id, `${'a'.repeat(62)}-2`);
});

test('library: plan first, then history, by last done and name', () => {
  const plan = demo();
  const sessions = freeze([
    session(1, [entry('old-b'), entry('demo-plank')]),
    session(3, [entry('old-a'), entry('old-c', {}, [[5, 5, false]])]),
    session(2, [entry('demo-curl')]),
  ]);
  const list = P.library(plan, sessions);
  assert.equal(list.length, plan.exercises.length + 3);
  assert.deepEqual(list.filter((i) => i.inPlan).slice(0, 2).map((i) => i.exercise.id), ['demo-curl', 'demo-plank']);
  assert.deepEqual(list.slice(plan.exercises.length).map((i) => [i.exercise.id, i.inPlan, i.lastDone?.slice(8, 10) ?? null]),
    [['old-a', false, '03'], ['old-b', false, '01'], ['old-c', false, null]]);
  const rest = list.filter((i) => i.inPlan && !i.lastDone).map((i) => i.exercise.name);
  assert.deepEqual(rest, [...rest].sort((a, b) => a.localeCompare(b, 'de')));
  assert.equal(P.library(null, sessions).length, 5);
});

test('library: an exercise is rebuilt from history with the same id', () => {
  const sessions = freeze([
    session(1, [entry('row', {}, [[20, 10], [25, 10], [30, 10]])]),
    session(2, [entry('row', { exerciseName: 'Rudern', range: [6, 10], restSeconds: 150, plannedSets: 4 },
      [[10, 5, true, 'warmup'], [35, 8], [35.1, 8], [40, 8], [99, 1, false]])]),
  ]);
  const [{ exercise, inPlan }] = P.library(null, sessions);
  assert.equal(inPlan, false);
  assert.deepEqual(exercise, {
    id: 'row', name: 'Rudern', loadType: 'external', metric: 'reps', progression: 'dynamic', range: [6, 10],
    restSeconds: 150, startWeight: 40, weightStep: 5, weights: null, warmup: [], sets: [{}, {}, {}, {}], note: '',
  });
});

test('library: odd history still gives valid exercises', () => {
  const odd = entry('odd', { exerciseName: '  ', range: [12.6, 0], restSeconds: 1e9, plannedSets: 0 }, [[5000, 3]]);
  const long = entry('long', { exerciseName: `${'n'.repeat(99)}🏋`, range: [5000, 7000], restSeconds: 1.4, plannedSets: 99.5 });
  const list = P.library(null, [session(1, [odd, long, entry('constructor'), entry('i'.repeat(65))])]);
  assert.deepEqual(list.map((i) => i.exercise.id).sort(), ['long', 'odd']);
  for (const { exercise } of list) valid(P.createPlan(exercise));
  const byId = Object.fromEntries(list.map((i) => [i.exercise.id, i.exercise]));
  assert.deepEqual([byId.odd.name, byId.odd.range, byId.odd.restSeconds, byId.odd.sets.length, byId.odd.startWeight, byId.odd.weightStep],
    ['Übung', [1, 13], 3600, 3, 0, 2.5]);
  assert.deepEqual([byId.long.name, byId.long.range, byId.long.restSeconds, byId.long.sets.length],
    ['n'.repeat(99), [3600, 3600], 1, 20]);
});

test('library: a large weight step needs to occur twice', () => {
  const step = (...weights) =>
    P.library(null, [session(1, [entry('m', {}, weights.map((w) => [w, 8]))])])[0].exercise.weightStep;
  assert.equal(step(20, 40), 2.5);
  assert.equal(step(30, 40, 45), 5);
  assert.equal(step(32, 40, 48, 56), 8);
  assert.equal(step(10, 20, 30), 10);
  assert.equal(step(14, 21, 28), 7);
});

test('findByName ignores case, spacing and Unicode form', () => {
  const known = P.library(P.createPlan(make('Seitheben am Kabel für die Schulter')), []);
  assert.equal(P.findByName(known, '  SEITHEBEN  am kabel fu\u0308r die schulter ').exercise, known[0].exercise);
  assert.equal(P.findByName(known, 'Seitheben'), null);
  assert.equal(P.findByName(known, ' '), null);
});

test('withExercise and createPlan', () => {
  const plan = base();
  assert.equal(plan.name, 'Mein Plan');
  assert.equal(plan.routines[0].name, 'Training');
  assert.equal(P.withExercise(plan, make('A')), plan);
  assert.equal(P.withExercise(plan, { id: 'e' }), plan);
  assert.equal(P.withExercise(plan, null), plan);
  assert.equal(P.createPlan({ id: 'e' }), null);
  let full = plan;
  for (let i = 0; i < 196; i += 1) full = P.withExercise(full, make(`n${i}`));
  valid(full);
  assert.equal(P.withExercise(full, make('one more')), full);
});

test('warm-up counts survive editing', () => {
  const plan = P.createPlan({ ...make('A'), warmup: [{}, {}] });
  assert.deepEqual(plan.exercises[0].warmup, [{}, {}]);
  assert.deepEqual(P.updateExercise(plan, 'a', { restSeconds: 60 }).exercises[0].warmup, [{}, {}]);
  assert.deepEqual(P.updateExercise(plan, 'a', { warmup: [{}] }).exercises[0].warmup, [{}]);
  assert.equal(P.updateExercise(plan, 'a', { warmup: Array(11).fill({}) }), plan);
  assert.equal(P.updateExercise(plan, 'a', { warmup: 6 }), plan);
  assert.equal(P.updateExercise(plan, 'a', { warmup: 5 }).exercises[0].warmup.length, 5);
  const older = P.createPlan({ ...make('A'), warmup: Array(8).fill({}) });
  assert.equal(valid(P.updateExercise(older, 'a', { restSeconds: 60 })).exercises[0].warmup.length, 8);
});

test('updateExercise: valid changes only, all or nothing', () => {
  const plan = base();
  const next = valid(P.updateExercise(plan, 'a', { name: ' Neu ', range: [5, 8], sets: [{}], id: 'other', junk: 1 }));
  assert.deepEqual([next.exercises[0].id, next.exercises[0].name, next.exercises[0].range, next.exercises[0].sets],
    ['a', 'Neu', [5, 8], [{}]]);
  assert.equal(plan.exercises[0].name, 'A');
  for (const changes of [{ name: 'b' }, { name: '' }, { range: [9, 8] }, { name: 'Ok', restSeconds: -1 }, {}, { name: 'A' },
    { restSeconds: undefined }]) {
    assert.equal(P.updateExercise(plan, 'a', changes), plan, JSON.stringify(changes));
  }
  assert.equal(P.updateExercise(plan, 'nope', { name: 'N' }), plan);
  assert.equal(P.updateExercise(plan, 'a', { name: 'a' }).exercises[0].name, 'a');
});

test('load type and metric only change without finished trainings', () => {
  const plan = base();
  const done = [session(1, [entry('a')])];
  const running = [session(1, [entry('a')], null)];
  assert.equal(P.canChangeKind(done, 'a'), false);
  assert.equal(P.canChangeKind(done, 'b'), true);
  assert.equal(P.canChangeKind(running, 'a'), true);
  for (const changes of [{ loadType: 'assisted' }, { metric: 'seconds' }]) {
    assert.equal(P.updateExercise(plan, 'a', changes), plan);
    assert.equal(P.updateExercise(plan, 'a', changes, done), plan);
    valid(P.updateExercise(plan, 'a', changes, []));
    assert.notEqual(P.updateExercise(plan, 'a', changes, running), plan);
  }
  assert.notEqual(P.updateExercise(plan, 'a', { loadType: 'external', restSeconds: 5 }, done), plan);
});

test('removeExercise: only unused and never the last', () => {
  const plan = base();
  assert.deepEqual(valid(P.removeExercise(plan, 'c')).exercises.map((e) => e.id), ['a', 'b', 'd']);
  assert.equal(P.removeExercise(plan, 'a'), plan);
  assert.equal(P.removeExercise(plan, 'nope'), plan);
  const alt = P.toggleAlternative(plan, 'training', 0, 0, 'c');
  assert.equal(P.removeExercise(alt, 'c'), alt);
  const one = P.createPlan(make('A'));
  assert.equal(P.removeExercise(one, 'a'), one);
});

test('plan and routines', () => {
  const plan = base();
  assert.equal(valid(P.renamePlan(plan, ' Neu ')).name, 'Neu');
  assert.equal(P.renamePlan(plan, ''), plan);
  const two = valid(P.addRoutine(plan, 'Training', 'c'));
  assert.deepEqual(two.routines.map((r) => r.id), ['training', 'training-2']);
  assert.equal(P.addRoutine(plan, ' ', 'c'), plan);
  assert.equal(P.addRoutine(plan, 'X', 'nope'), plan);
  assert.equal(valid(P.renameRoutine(two, 'training-2', 'Beine')).routines[1].name, 'Beine');
  assert.equal(P.renameRoutine(two, 'nope', 'Beine'), two);
  assert.equal(P.renameRoutine(two, 'training', 'x'.repeat(101)), two);
  const three = valid(P.copyRoutine(two, 'training'));
  assert.deepEqual(three.routines.map((r) => r.name), ['Training', 'Training (Kopie)', 'Training']);
  assert.deepEqual(three.routines[1].blocks, two.routines[0].blocks);
  const long = valid(P.copyRoutine(P.renameRoutine(plan, 'training', 'r'.repeat(100)), 'training'));
  assert.equal(long.routines[1].name, `${'r'.repeat(92)} (Kopie)`);
  assert.equal(P.copyRoutine(plan, 'nope'), plan);
  assert.deepEqual(valid(P.moveRoutine(two, 'training', 1)).routines.map((r) => r.id), ['training-2', 'training']);
  assert.equal(P.moveRoutine(two, 'training', -1), two);
  assert.equal(P.moveRoutine(two, 'training-2', 1), two);
  assert.equal(P.moveRoutine(two, 'nope', 1), two);
  assert.deepEqual(valid(P.removeRoutine(two, 'training')).routines.map((r) => r.id), ['training-2']);
  assert.equal(P.removeRoutine(plan, 'training'), plan);
  let full = plan;
  for (let i = 1; i < 50; i += 1) full = P.addRoutine(full, 'R', 'a');
  valid(full);
  assert.equal(P.addRoutine(full, 'R', 'a'), full);
  assert.equal(P.copyRoutine(full, 'training'), full);
});

test('blocks: add, remove, move, join, split', () => {
  const plan = base();
  assert.deepEqual(shape(plan), [['a'], ['b']]);
  assert.deepEqual(shape(valid(P.addSlot(plan, 'training', 'a'))), [['a'], ['b'], ['a']]);
  assert.equal(P.addSlot(plan, 'training', 'nope'), plan);
  assert.equal(P.addSlot(plan, 'nope', 'a'), plan);
  assert.deepEqual(shape(valid(P.moveBlock(plan, 'training', 0, 1))), [['b'], ['a']]);
  for (const [b, direction] of [[0, -1], [1, 1], [5, 1], [0, 0]]) assert.equal(P.moveBlock(plan, 'training', b, direction), plan);

  const joined = valid(P.joinBlock(plan, 'training', 1));
  assert.deepEqual(shape(joined), [['a', 'b']]);
  assert.equal(P.joinBlock(plan, 'training', 0), plan);
  assert.equal(P.joinBlock(plan, 'training', 2), plan);
  assert.deepEqual(shape(valid(P.splitBlock(joined, 'training', 0))), [['a'], ['b']]);
  assert.equal(P.splitBlock(plan, 'training', 0), plan);
  const twice = P.addSlot(plan, 'training', 'b');
  assert.equal(P.joinBlock(twice, 'training', 2), twice);
  const alt = P.toggleAlternative(plan, 'training', 0, 0, 'b');
  assert.equal(P.joinBlock(alt, 'training', 1), alt);

  assert.deepEqual(shape(valid(P.removeSlot(joined, 'training', 0, 0))), [['b']]);
  assert.deepEqual(shape(valid(P.removeSlot(plan, 'training', 0, 0))), [['b']]);
  assert.equal(P.removeSlot(plan, 'training', 0, 1), plan);
  const one = P.removeSlot(plan, 'training', 0, 0);
  assert.equal(P.removeSlot(one, 'training', 0, 0), one);
});

test('limits of blocks and slots', () => {
  let plan = base();
  for (let i = 2; i < 50; i += 1) plan = P.addSlot(plan, 'training', 'a');
  valid(plan);
  assert.equal(P.addSlot(plan, 'training', 'a'), plan);
  const joined = P.joinBlock(plan, 'training', 1);
  const refilled = P.addSlot(joined, 'training', 'a');
  assert.equal(P.splitBlock(refilled, 'training', 0), refilled);

  let big = base();
  for (let i = 0; i < 11; i += 1) big = P.addSlot(P.withExercise(big, make(`n${i}`)), 'training', `n${i}`);
  for (let i = 0; i < 9; i += 1) big = P.joinBlock(big, 'training', 1);
  assert.equal(valid(big).routines[0].blocks[0].slots.length, 10);
  assert.equal(P.joinBlock(big, 'training', 1), big);
  for (const id of ['a', 'b', 'c', 'd', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5']) big = P.toggleAlternative(big, 'training', 1, 0, id);
  assert.equal(valid(big).routines[0].blocks[1].slots[0].alternatives.length, 10);
  assert.equal(P.toggleAlternative(big, 'training', 1, 0, 'n6'), big);
});

test('alternatives, replace and set count', () => {
  const plan = P.joinBlock(base(), 'training', 1);
  const alt = valid(P.toggleAlternative(plan, 'training', 0, 0, 'c'));
  assert.deepEqual(shape(alt), [['a|c', 'b']]);
  assert.deepEqual(shape(P.toggleAlternative(alt, 'training', 0, 0, 'c')), [['a', 'b']]);
  for (const id of ['a', 'b', 'nope']) assert.equal(P.toggleAlternative(plan, 'training', 0, 0, id), plan);
  assert.equal(P.toggleAlternative(plan, 'training', 0, 2, 'c'), plan);

  assert.deepEqual(shape(valid(P.replaceSlot(alt, 'training', 0, 0, 'd'))), [['d|c', 'b']]);
  assert.deepEqual(shape(valid(P.replaceSlot(alt, 'training', 0, 0, 'c'))), [['c|a', 'b']]);
  for (const id of ['a', 'b', 'nope']) assert.equal(P.replaceSlot(alt, 'training', 0, 0, id), alt);

  const counted = valid(P.setSlotCount(plan, 'training', 0, 1, 2));
  assert.equal(counted.routines[0].blocks[0].slots[1].setCount, 2);
  assert.equal(valid(P.setSlotCount(counted, 'training', 0, 1, null)).routines[0].blocks[0].slots[1].setCount, null);
  for (const n of [0, 21, 1.5, '2', undefined, null]) assert.equal(P.setSlotCount(plan, 'training', 0, 1, n), plan);
});

test('random operations always leave a usable plan', () => {
  let seed = 7;
  const rand = (n) => { // mulberry32
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  const pick = (list) => list[rand(list.length)];
  const names = ['Curl', 'curl ', 'Übung', 'Жим', 'constructor', 'x'.repeat(100), '', 'Plank', 'A', 'B'];
  const sessions = [];
  const changed = new Set();
  let plan = demo();

  for (let step = 0; step < 3000; step += 1) {
    const known = P.library(plan, sessions);
    const routine = pick(plan.routines);
    const r = rand(8) ? routine.id : 'nope';
    const b = rand(routine.blocks.length + 1);
    const s = rand((routine.blocks[b]?.slots.length ?? 1) + (rand(5) ? 0 : 1));
    const ex = rand(8) ? pick(plan.exercises).id : 'nope';
    const direction = pick([-1, 1]);
    const ops = {
      create: () => {
        const e = P.newExercise({ name: pick(names), loadType: pick(['external', 'bodyweight', 'assisted']),
          metric: pick(['reps', 'seconds']) }, known);
        return e ? P.withExercise(plan, e) : plan;
      },
      restore: () => P.withExercise(plan, pick(known).exercise),
      update: () => P.updateExercise(plan, ex, pick([{ name: pick(names) }, { range: [rand(20), rand(40)] },
        { sets: rand(22) }, { restSeconds: rand(300) }, { metric: 'seconds' }, { loadType: 'assisted' },
        { weightStep: pick([null, 0, 1.25]) }, { weights: pick([null, [5, 10], [10, 5]]) }]), sessions),
      removeExercise: () => P.removeExercise(plan, ex),
      renamePlan: () => P.renamePlan(plan, pick(names)),
      addRoutine: () => P.addRoutine(plan, pick(names), ex),
      renameRoutine: () => P.renameRoutine(plan, r, pick(names)),
      copyRoutine: () => P.copyRoutine(plan, r),
      removeRoutine: () => P.removeRoutine(plan, r),
      moveRoutine: () => P.moveRoutine(plan, r, direction),
      addSlot: () => P.addSlot(plan, r, ex),
      removeSlot: () => P.removeSlot(plan, r, b, s),
      moveBlock: () => P.moveBlock(plan, r, b, direction),
      joinBlock: () => P.joinBlock(plan, r, b),
      splitBlock: () => P.splitBlock(plan, r, b),
      toggleAlternative: () => P.toggleAlternative(plan, r, b, s, ex),
      replaceSlot: () => P.replaceSlot(plan, r, b, s, ex),
      setSlotCount: () => P.setSlotCount(plan, r, b, s, pick([null, 0, 1, 3, 20])),
    };
    const name = pick(Object.keys(ops));
    const next = ops[name]();
    if (next !== plan) changed.add(name);
    plan = valid(next);

    for (const { id } of plan.routines) {
      const workout = createSession(plan, id, sessions, { id: `w${step}`, now: new Date(step * 60000).toISOString() });
      assert.ok(estimateMinutes(plan, id) >= 5);
      assert.ok(Array.isArray(readyToIncrease(plan, id, sessions)));
      if (id === plan.routines[0].id && step % 97 === 0) {
        for (const set of workout.blocks.flatMap((x) => x.slots).flatMap((x) => x.entry.sets)) set.done = true;
        sessions.push(finishSession(workout, workout.startedAt));
        if (sessions.length > 10) sessions.shift();
      }
    }
  }
  assert.equal(changed.size, 18, [...changed].join(' '));
});

test('summaries of slots and routines', () => {
  const plan = base();
  const e = plan.exercises[0];
  assert.equal(P.slotText(e, null), '3 Sätze · 8–12 Wdh · Pause 2:00');
  assert.equal(P.slotText({ ...e, metric: 'seconds', range: [30, 30], restSeconds: 45 }, 1), '1 Satz · 30 s · Pause 0:45');
  assert.equal(P.slotText(e, 9), P.slotText(e, null));
  assert.equal(P.routineText(plan, 'training'), '2 Übungen · ca. 20 Min.');
  assert.equal(P.routineText(P.removeSlot(plan, 'training', 1, 0), 'training'), '1 Übung · ca. 10 Min.');
});

test('the weight steps offered hold the present one', () => {
  assert.deepEqual(P.stepChoices(2.5), [1, 1.25, 2, 2.5, 5, 10]);
  assert.deepEqual(P.stepChoices(null), [1, 1.25, 2, 2.5, 5, 10]);
  assert.deepEqual(P.stepChoices(1.5), [1, 1.25, 1.5, 2, 2.5, 5, 10]);
});

test('library: an exercise from history brings the note of its last finished training', () => {
  const sessions = [
    session(1, [entry('row', { note: 'alt' })]),
    session(2, [entry('row', { note: 'neu' })]),
    session(3, [entry('row', { note: 'läuft noch' })], null),
  ];
  assert.equal(P.library(null, sessions)[0].exercise.note, 'neu');
  assert.equal(P.library(null, [...sessions, session(4, [entry('row')])])[0].exercise.note, '');
});

test('withNotes: only the named exercises change, unknown ids and too long notes are left out', () => {
  const plan = base();
  const next = valid(P.withNotes(plan, { b: 'Griff eng', weg: 'x' }));
  assert.deepEqual(next.exercises.map((e) => e.note), ['', 'Griff eng', '', '']);
  assert.equal(P.withNotes(next, { b: 'Griff eng', weg: 'x' }), next);
  assert.equal(P.withNotes(plan, { a: 'x'.repeat(1001) }), plan);
});
