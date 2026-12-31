import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adviceOf, applyChange, checkChange } from '../advice.js';
import { validatePlan } from '../formats.js';
import { setSlotCount } from '../plan.js';

const KNEE = 'demo-kniebeuge'; // here 3 sets of 8–12 reps with 2:00 of rest, in both routines
const demo = () => {
  const raw = JSON.parse(readFileSync(new URL('../demo-plan.json', import.meta.url)));
  Object.assign(raw.exercises.find((e) => e.id === KNEE), { range: [8, 12], restSeconds: 120 });
  return validatePlan(raw).plan;
};
const ROUTINE = 'demo-kurz';
const exercise = (plan) => plan.exercises.find((e) => e.id === KNEE);
const slotOf = (plan, routineId) => plan.routines.find((r) => r.id === routineId).blocks.flatMap((b) => b.slots)
  .find((s) => s.exerciseId === KNEE);
/** The plan with this setCount of the squat in a routine. */
const counted = (plan, routineId, count) => {
  const blocks = plan.routines.find((r) => r.id === routineId).blocks;
  const b = blocks.findIndex((x) => x.slots.some((s) => s.exerciseId === KNEE));
  return setSlotCount(plan, routineId, b, blocks[b].slots.findIndex((s) => s.exerciseId === KNEE), count);
};
// Neither routine has its own number of sets.
const plain = () => counted(counted(demo(), 'demo-lang', null), ROUTINE, null);

const training = (day, extra = {}) => {
  const e = exercise(plain());
  return {
    id: `s${day}`, startedAt: `2030-01-${String(day).padStart(2, '0')}T10:00:00.000Z`, routineId: ROUTINE, bodyweight: null,
    blocks: [{ slots: [{ setCount: null, entry: {
      exerciseId: KNEE, exerciseName: e.name, loadType: e.loadType, metric: e.metric, range: [...e.range], restSeconds: e.restSeconds,
      plannedSets: 3, note: '', sets: [{ type: 'work', weight: 30, value: 8, rir: null, done: extra.done ?? true }], ...extra,
    } }] }],
  };
};
const three = () => [training(1), training(3), training(5)];
const check = (raw, plan = plain(), sessions = three()) => checkChange({ exercise: 1, ...raw }, { plan, sessions }, 's5');
const rest = exercise(plain()).restSeconds;

test('checkChange: a change within the limits, as it is kept', () => {
  assert.deepEqual(check({ kind: 'sets', value: 4 }), { exerciseId: KNEE, kind: 'sets', value: 4 });
  assert.deepEqual(check({ kind: 'sets', value: 2 }), { exerciseId: KNEE, kind: 'sets', value: 2 });
  assert.deepEqual(check({ kind: 'rest', value: rest + 34 }), { exerciseId: KNEE, kind: 'rest', value: rest + 30 });
  assert.deepEqual(check({ kind: 'range', value: 6, to: 10 }), { exerciseId: KNEE, kind: 'range', value: 6, to: 10 });
  assert.deepEqual(check({ kind: 'sets', value: 3 }, counted(plain(), ROUTINE, 2)).value, 3);
});

test('checkChange: anything else is dropped', () => {
  const bad = [
    null, {}, { kind: 'none' }, { kind: 'weight', value: 40 }, { kind: 'sets' }, { kind: 'sets', value: '4' },
    { kind: 'sets', value: 3 }, { kind: 'sets', value: 5 }, { kind: 'sets', value: 1 }, { kind: 'sets', value: 4, exercise: 2 },
    { kind: 'sets', value: 4, exercise: 0 }, { kind: 'sets', value: 4, exercise: '1' },
    { kind: 'rest', value: rest }, { kind: 'rest', value: rest + 7 }, { kind: 'rest', value: rest + 75 }, { kind: 'rest', value: rest - 90 },
    { kind: 'range', value: 8, to: 12 }, { kind: 'range', value: 2, to: 10 }, { kind: 'range', value: 8, to: 18 },
    { kind: 'range', value: 10, to: 10 }, { kind: 'range', value: 8 }, { kind: 'range', value: 8.5, to: 12 },
  ];
  for (const raw of bad) assert.equal(checkChange(raw && { exercise: 1, ...raw }, { plan: plain(), sessions: three() }, 's5'), null, JSON.stringify(raw));
  const one = { kind: 'sets', value: 4 };
  assert.equal(check(one, null), null, 'no plan');
  assert.equal(check(one, { ...plain(), routines: [] }), null, 'routine gone');
  assert.equal(check(one, { ...plain(), exercises: [] }), null, 'exercise gone');
  assert.equal(check(one, plain(), three().slice(1)), null, 'two trainings are too few');
  assert.equal(check(one, plain(), [training(1, { done: false }), training(3), training(5)]), null, 'one without a done set');
  assert.equal(check(one, plain(), [...three().slice(1), training(7)]), null, 'a later training does not count');
  const seconds = [training(1), training(3), training(5, { metric: 'seconds' })];
  assert.equal(check(one, plain(), seconds), null, 'counted differently now');
  const few = plain();
  exercise(few).restSeconds = 20;
  assert.equal(check({ kind: 'rest', value: 15 }, few), null, 'below 30 s');
});

test('applyChange: rest and range belong to the exercise', () => {
  const plan = plain();
  const before = structuredClone(plan);
  assert.equal(exercise(applyChange(plan, ROUTINE, { exerciseId: KNEE, kind: 'rest', value: 150 })).restSeconds, 150);
  assert.deepEqual(exercise(applyChange(plan, ROUTINE, { exerciseId: KNEE, kind: 'range', value: 6, to: 10 })).range, [6, 10]);
  assert.deepEqual(plan, before, 'never changed in place');
  assert.equal(applyChange(plan, 'gone', { exerciseId: KNEE, kind: 'rest', value: 150 }), plan);
});

test('applyChange: the number of sets changes where the routine takes it from', () => {
  const sets = (value) => ({ exerciseId: KNEE, kind: 'sets', value });
  const exercised = applyChange(plain(), ROUTINE, sets(4));
  assert.equal(exercise(exercised).sets.length, 4);
  assert.equal(slotOf(exercised, ROUTINE).setCount, null);
  const own = applyChange(counted(plain(), ROUTINE, 1), ROUTINE, sets(2));
  assert.deepEqual([slotOf(own, ROUTINE).setCount, exercise(own).sets.length], [2, 3]);
  const all = applyChange(counted(plain(), ROUTINE, 2), ROUTINE, sets(3));
  assert.deepEqual([slotOf(all, ROUTINE).setCount, exercise(all).sets.length], [null, 3]);
  const more = applyChange(counted(plain(), ROUTINE, 3), ROUTINE, sets(4));
  assert.deepEqual([slotOf(more, ROUTINE).setCount, exercise(more).sets.length], [null, 4]);
  for (const plan of [exercised, own, all, more]) assert.deepEqual(validatePlan(plan).plan, plan);
});

const advised = (change, plan = plain(), sessions = three()) => {
  const last = sessions.find((s) => s.id === 's5');
  last.ai = { change: { exerciseId: KNEE, ...change } };
  return adviceOf({ plan, sessions }, last);
};
const NAME = exercise(plain()).name;

test('adviceOf: worded from the current plan, done once the plan has it', () => {
  assert.deepEqual(advised({ kind: 'rest', value: 150 }, plain()),
    { done: false, text: `${NAME}: Pause 2:00 → 2:30 min · in allen Routinen` });
  assert.equal(advised({ kind: 'sets', value: 4 }).text, `${NAME}: 3 → 4 Arbeitssätze · in allen Routinen`);
  assert.equal(advised({ kind: 'range', value: 6, to: 10 }).text, `${NAME}: 8–12 → 6–10 Wdh · in allen Routinen`);
  // The other routine has a number of its own: only this one changes.
  assert.equal(advised({ kind: 'sets', value: 3 }, counted(counted(demo(), 'demo-lang', 3), ROUTINE, 2)).text,
    `${NAME}: 2 → 3 Arbeitssätze`);
  for (const change of [{ kind: 'rest', value: 150 }, { kind: 'sets', value: 4 }, { kind: 'range', value: 6, to: 10 }]) {
    const open = advised(change);
    const applied = advised(change, applyChange(plain(), ROUTINE, { exerciseId: KNEE, ...change }));
    assert.deepEqual(applied, { done: true, text: open.text }, change.kind);
  }
});

test('adviceOf: nothing once the exercise was trained again, or without its place', () => {
  const change = { kind: 'rest', value: 150 };
  assert.equal(advised(change, plain(), [...three(), training(7, { done: false })]), null);
  assert.equal(advised(change, null), null);
  assert.equal(advised(change, { ...plain(), routines: [] }), null);
  assert.equal(adviceOf({ plan: plain(), sessions: three() }, training(5)), null, 'no change kept');
});

test('a change of sets after a shortened training is judged and worded against the plan', () => {
  // The plan has 3 sets, the training was cut to 2.
  const cut = () => [training(1), training(3), { ...training(5, { plannedSets: 2 }), minutes: 30 }];
  assert.equal(check({ kind: 'sets', value: 3 }, plain(), cut()), null, 'what the plan has is no change');
  const change = check({ kind: 'sets', value: 4 }, plain(), cut());
  assert.deepEqual(change, { exerciseId: KNEE, kind: 'sets', value: 4, from: 3 });
  assert.equal(check({ kind: 'sets', value: 1 }, plain(), cut()), null, 'two below the plan');
  const open = advised(change, plain(), cut());
  assert.deepEqual(open, { done: false, text: `${NAME}: 3 → 4 Arbeitssätze · in allen Routinen` });
  const applied = applyChange(plain(), ROUTINE, change);
  assert.equal(exercise(applied).sets.length, 4);
  assert.deepEqual(advised(change, applied, cut()), { done: true, text: open.text });
  // Two sets in the plan do not read as done just because the training had two.
  const two = advised({ kind: 'sets', value: 2 }, plain(), cut());
  assert.equal(two.done, false);
  // Without `from`, as from a file that lost it, only the new number is said.
  assert.deepEqual(advised({ kind: 'sets', value: 4 }, applied, cut()), { done: true, text: `${NAME}: 4 Arbeitssätze` });
});
