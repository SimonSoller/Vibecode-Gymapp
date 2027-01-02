// Walking: counted in minutes with a speed level, without any progression, RIR, rest or muscles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adviceOf, checkChange } from '../advice.js';
import { aiReport, summaryPrompt } from '../aireport.js';
import * as F from '../formats.js';
import {
  asksRir, capSets, changeWarmup, createEntry, createSession, entrySeconds, finishSession, formatSet, paceOf,
  readyToIncrease, routineSeconds, workoutSecondsLeft,
} from '../logic.js';
import { muscleInfo, weeklySets } from '../muscles.js';
import { CARDIO, canChangeKind, library, newExercise, slotText, updateExercise } from '../plan.js';
import { adaptSets, getHistory, suggestSets, targetRir, updateSuggestions } from '../progression.js';
import { limitFor, shortenRoutine, shortenWorkout, trainingMinutes } from '../shorten.js';
import { exerciseStats, progressSinceStart, recordFinder, sessionSummary } from '../stats.js';

const ex = (id, name, o = {}) => ({
  id, name, loadType: 'external', metric: 'reps', progression: 'classic', range: [8, 12], restSeconds: 75,
  startWeight: 20, weightStep: 2.5, weights: null, warmup: [], sets: [{}, {}, {}], note: '', ...o,
});
const walk = (minutes = 30, o = {}) => ({ ...ex('walk', 'Gehen (Laufband)'), ...CARDIO, range: [minutes, minutes], warmup: [], sets: [{}], ...o });
const planOf = (exercises) => ({
  schemaVersion: 1, name: 'Test', exercises,
  routines: [{ id: 'r', name: 'R', blocks: exercises.map((e) => ({ slots: [{ exerciseId: e.id, alternatives: [], setCount: null }] })) }],
});
const NOW = '2030-02-01T10:00:00.000Z';
const start = (plan, sessions = [], o = {}, counts, cut) => createSession(plan, 'r', sessions,
  { id: 'now', now: NOW, ...o }, counts, cut);
const entryOf = (session, id) => session.blocks.flatMap((b) => b.slots).map((s) => s.entry).find((e) => e.exerciseId === id);

// A finished training of the plan: `values` per exercise id as [weight, value] per set.
function trained(plan, day, values, { minutes, took = 45 } = {}) {
  const startedAt = `2030-01-${String(day).padStart(2, '0')}T10:00:00.000Z`;
  const session = createSession(plan, 'r', [], { id: `s${day}`, now: startedAt, minutes });
  for (const { entry } of session.blocks.flatMap((b) => b.slots)) {
    const list = values[entry.exerciseId] ?? [];
    entry.sets = list.map(([weight, value]) => ({
      type: 'work', weight, value, rir: null, done: true, action: null, suggestion: null, previous: null,
    }));
  }
  return finishSession(session, new Date(Date.parse(startedAt) + took * 60000).toISOString());
}

const squat = () => ex('squat', 'Kniebeuge');
const withWalk = (minutes, o) => planOf([squat(), walk(minutes, o)]);

test('a plan with a walk survives export and import unchanged; older plans import as before', () => {
  const plan = withWalk(30);
  const first = F.validatePlan(plan);
  assert.ok(first.ok, first.errors?.join());
  const again = F.validatePlan(JSON.parse(F.planToJson(first.plan)));
  assert.deepEqual(again.plan, first.plan);
  assert.deepEqual(again.plan.exercises[1], walk(30));
  // Rest, warm-ups and weight steps make no sense for it.
  const odd = F.validatePlan(planOf([walk(20, { restSeconds: 90, warmup: 2, weightStep: 5, weights: [1, 2] })])).plan.exercises[0];
  assert.deepEqual([odd.restSeconds, odd.warmup, odd.weightStep, odd.weights], [0, [], null, null]);
  for (const bad of [{ loadType: 'bodyweight' }, { range: [20, 30] }, { range: [301, 301] }, { range: [0, 0] }]) {
    assert.equal(F.validatePlan(planOf([walk(30, bad)])).ok, false, JSON.stringify(bad));
  }
});

test('a training with a walk survives backup and history files; CSV keeps minutes and level apart from kg', () => {
  const session = trained(withWalk(30), 5, { squat: [[40, 8]], walk: [[5.5, 30]] });
  const backup = JSON.parse(JSON.stringify(F.createBackup({ plan: withWalk(30), sessions: [session], active: null }, NOW)));
  const read = F.validateBackup(backup);
  assert.deepEqual(read.data.sessions, [session]);
  assert.deepEqual(F.validateHistory(backup).sessions, [session]);
  const [head, kg, walking] = F.sessionsToCsv([session]).slice(1).split('\r\n');
  assert.ok(head.endsWith(';note;minutes;speed_level'));
  assert.ok(kg.endsWith(';1;work;40,0;8;;;;;'), kg);
  assert.ok(walking.endsWith(';1;work;;;;;;30;5,5'), walking);
});

test('no suggestion, no RIR, no warm-ups; prefilled with the last time', () => {
  const plan = withWalk(30);
  const first = entryOf(start(plan), 'walk');
  assert.deepEqual(first.sets.map((s) => [s.type, s.weight, s.value, s.suggestion, s.action]), [['work', 0, 30, null, null]]);
  const sessions = [trained(plan, 5, { walk: [[5.5, 40]] })];
  const entry = entryOf(start(plan, sessions), 'walk');
  assert.deepEqual([entry.sets[0].weight, entry.sets[0].value], [5.5, 40]);
  assert.deepEqual(entry.sets[0].previous, { weight: 5.5, value: 40, rir: null });
  assert.equal(getHistory(sessions, 'walk').length, 1);
  assert.deepEqual(suggestSets(walk(), getHistory(sessions, 'walk'), { now: NOW }), []);
  assert.deepEqual(adaptSets(walk(), [], entry.sets, []), []);
  updateSuggestions(entry, walk(), sessions, start(plan, sessions));
  assert.equal(entry.sets[0].suggestion, null);
  assert.deepEqual(readyToIncrease(plan, 'r', sessions, { now: NOW }).filter((n) => n.startsWith('Gehen')), []);
  assert.equal(targetRir(entry, 0), null);
  assert.equal(changeWarmup(entry, 1, walk(), sessions, null), false);
  assert.equal(formatSet(entry, { weight: 5.5, value: 30 }), '30 Min. · Stufe 5,5');
  assert.equal(formatSet(entry, { weight: 0, value: 30, rir: 1 }), '30 Min.');
});

test('a walk does not stand in the way of asking for the RIR', () => {
  const session = start(planOf([walk(), squat()]));
  const [walking, ...sets] = [entryOf(session, 'walk').sets[0], ...entryOf(session, 'squat').sets];
  walking.done = true;
  for (const set of sets.slice(0, 2)) Object.assign(set, { done: true, rir: 1 });
  sets[2].done = true;
  assert.equal(asksRir({ session }, sets[2]), true);
});

test('durations: real minutes, never stretched by the pace', () => {
  const plan = withWalk(30);
  const alone = routineSeconds(planOf([squat()]), 'r');
  assert.equal(routineSeconds(plan, 'r'), alone + 1800);
  assert.equal(routineSeconds(plan, 'r', 1.4), alone * 1.4 + 1800);
  const session = start(plan);
  assert.equal(entrySeconds(entryOf(session, 'walk'), 1.4), 1800);
  assert.equal(workoutSecondsLeft(session, 0, null, 1.4), alone * 1.4 + 1800);
  // While walking, up to its own length counts down, as it is.
  for (const set of entryOf(session, 'squat').sets) set.done = true;
  assert.equal(workoutSecondsLeft(session, 600, { b: 1, s: 0, i: 0 }, 1.4), 1200);
});

test('the pace is learned without the walk', () => {
  const plan = planOf([ex('squat', 'Kniebeuge', { sets: [{}, {}, {}, {}, {}] }), walk(30)]);
  const done = { squat: Array.from({ length: 5 }, () => [40, 8]) };
  const estimate = 180 + 5 * 120;
  const ofDays = (walked) => [1, 2, 3, 4].map((day) => trained(plan, day,
    { ...done, ...(walked && { walk: [[5, walked]] }) }, { took: (estimate * 1.4) / 60 + walked }));
  assert.ok(Math.abs(paceOf(ofDays(0)) - 1.4) < 0.01);
  assert.ok(Math.abs(paceOf(ofDays(40)) - 1.4) < 0.01);
});

// ---------- Short of time ----------

// Warm-up 180 s and three sets of 120 s: the strength part takes 540 s, that is 9 minutes.
const FULL = 9;
const cutRoutine = (minutes, { planned = 30, force, sessions = [], sets } = {}) => shortenRoutine(
  withWalk(planned, sets && { sets }), 'r', sessions, minutes, { force });

test('enough time leaves everything; the walk gives way first, in steps of 5', () => {
  assert.deepEqual(cutRoutine(FULL + 30), { sets: [3, 1], seconds: 2340, fits: true });
  assert.deepEqual(cutRoutine(null), { sets: [3, 1], seconds: 2340, fits: true });
  assert.deepEqual(cutRoutine(FULL + 29), { sets: [3, 1], walk: [null, 25], seconds: 2040, fits: true });
  assert.deepEqual(cutRoutine(FULL + 20).walk, [null, 20]);
  assert.deepEqual(cutRoutine(FULL + 15), { sets: [3, 1], walk: [null, 15], seconds: 1440, fits: true });
});

test('the walk gives way by half at most, rounded up to 5; only then sets are cut', () => {
  for (const [planned, least] of [[30, 15], [25, 15], [20, 10], [15, 10], [10, 5], [5, 5], [8, 5], [3, 3]]) {
    const found = cutRoutine(1, { planned });
    assert.equal(found.walk?.[1] ?? planned, least, `${planned}`);
    assert.equal(found.sets[1], 1, 'never left out by itself');
    assert.equal(found.fits, false);
  }
  // A minute short of the walk's least: a set goes, and the walk stays at it.
  const found = cutRoutine(FULL + 14);
  assert.deepEqual([found.sets, found.walk, found.fits], [[2, 1], [null, 15], true]);
  assert.equal(found.seconds, 180 + 240 + 900);
});

test('time the cut sets leave unused goes back to the walk in whole steps', () => {
  // Sets of 5 minutes: two of them do not fit beside 15 minutes of walking, so the squats go as a whole.
  const plan = planOf([ex('squat', 'Kniebeuge', { restSeconds: 255 }), walk(30)]);
  const found = shortenRoutine(plan, 'r', [], 27);
  assert.deepEqual([found.sets, found.walk, found.fits], [[0, 1], [null, 20], true]);
});

test('only by hand is a walk left out; forced in is the same as not forced', () => {
  assert.deepEqual(cutRoutine(FULL, { force: { walk: false } }), { sets: [3, 0], seconds: 540, fits: true });
  for (const minutes of [10, 20, 27, 45]) {
    assert.deepEqual(cutRoutine(minutes, { force: { walk: true } }), cutRoutine(minutes));
  }
});

test('the pace counts for the sets, not for the walk', () => {
  const plan = withWalk(30);
  const slow = [1, 2, 3, 4].map((day) => {
    const p = planOf([ex('row', 'Rudern', { sets: [{}, {}, {}, {}, {}] })]);
    return trained(p, day, { row: Array.from({ length: 5 }, () => [20, 8]) }, { took: (780 * 1.4) / 60 });
  });
  const pace = paceOf(slow);
  assert.ok(Math.abs(pace - 1.4) < 1e-9);
  // 9 * 1.4 = 12.6 minutes of sets, so 33 leave 20 for walking.
  const found = shortenRoutine(plan, 'r', slow, 33);
  assert.deepEqual([found.sets, found.walk, found.fits], [[3, 1], [null, 20], true]);
  assert.ok(Math.abs(found.seconds - (540 * pace + 1200)) < 1e-6);
  assert.ok(shortenRoutine(plan, 'r', slow, 27).sets[0] < 3);
});

test('several walks give way from the last one up', () => {
  const plan = planOf([walk(30), walk(20, { id: 'late' })]);
  assert.deepEqual(shortenRoutine(plan, 'r', [], 45).walk, [null, 10]);
  assert.deepEqual(shortenRoutine(plan, 'r', [], 35).walk, [20, 10]);
});

test('a shortened training starts with the shortened minutes and the last level; the next one with the planned ones', () => {
  const plan = withWalk(30);
  const sessions = [trained(plan, 2, { walk: [[5.5, 40]] })];
  const found = shortenRoutine(plan, 'r', sessions, FULL + 20);
  const minutes = trainingMinutes(limitFor(FULL + 20, 39), found, [3, 1]);
  assert.equal(minutes, FULL + 20);
  const session = start(plan, sessions, { minutes }, found.sets, found.walk);
  const [set] = entryOf(session, 'walk').sets;
  assert.deepEqual([set.value, set.weight], [20, 5.5]);
  assert.deepEqual(plan, withWalk(30), 'the plan is not changed');
  // Trained like this, at another level.
  const short = trained(plan, 9, { walk: [[6, 20]] }, { minutes });
  const [next] = entryOf(start(plan, [...sessions, short]), 'walk').sets;
  assert.deepEqual([next.value, next.weight], [40, 6]);
  assert.deepEqual(next.previous, { weight: 6, value: 20, rir: null });
  // Without an earlier full walk: the planned minutes.
  assert.equal(entryOf(start(plan, [short]), 'walk').sets[0].value, 30);
  // A training shortened elsewhere takes no longer for the walk than planned.
  const capped = start(plan, sessions, { minutes: 35 }, [2, 1]);
  assert.equal(entryOf(capped, 'walk').sets[0].value, 30);
});

test('a running workout: only an open walk is shortened, before any set', () => {
  const plan = withWalk(30);
  const session = start(plan);
  const shorten = (minutes, force) => shortenWorkout(session, [], minutes, { force });
  assert.deepEqual(shorten(39), { sets: [3, 1], seconds: 2340, fits: true });
  assert.deepEqual(shorten(30), { sets: [3, 1], walk: [null, 20], seconds: 1740, fits: true });
  const less = shorten(23);
  assert.deepEqual([less.sets, less.walk, less.fits], [[2, 1], [null, 15], true]);
  assert.deepEqual(shorten(20, { walk: false }).sets, [3, 0]);
  entryOf(session, 'walk').sets[0].done = true;
  assert.deepEqual(shorten(10, { walk: false }), { sets: [3, 1], seconds: 360, fits: true });
});

test('a running walk of two sets: what was walked counts towards the half, done sets stay', () => {
  const plan = withWalk(15, { sets: [{}, {}] });
  const session = start(plan);
  entryOf(session, 'walk').sets[0].done = true;
  const found = shortenWorkout(session, [], 1);
  assert.deepEqual([found.sets[1], found.walk[1]], [1, 0]);
  const sets = capSets(entryOf(session, 'walk').sets, 5);
  assert.deepEqual(sets.map((s) => [s.value, s.done]), [[15, true], [5, false]]);
  assert.equal(entryOf(session, 'walk').sets[1].value, 15, 'the sets themselves are left as they are');
});

// ---------- Evaluation and texts ----------

const history = () => {
  const plan = withWalk(30);
  return [
    trained(plan, 2, { squat: [[40, 8]], walk: [[5, 30]] }),
    trained(plan, 9, { squat: [[40, 8]], walk: [[6, 40]] }),
  ];
};

test('evaluation: curves for minutes and level, no records, trend, volume or muscles', () => {
  const sessions = history();
  const found = exerciseStats(sessions).find((e) => e.id === 'walk');
  assert.deepEqual(found.metrics, ['minutes', 'level']);
  assert.deepEqual(found.points.map((p) => [p.values.minutes, p.values.level]), [[30, 5], [40, 6]]);
  assert.deepEqual([found.trend, found.stagnating], [null, false]);
  assert.ok(found.points.every((p) => !p.records.length));
  assert.equal(progressSinceStart(found).percent, null);
  const summary = sessionSummary(sessions, 's9');
  assert.equal(summary.volume, 320, 'only the squats');
  assert.deepEqual(summary.exercises.find((e) => e.id === 'walk').records, []);
  assert.equal(summary.exercises.find((e) => e.id === 'walk').percent, null);
  assert.equal(recordFinder(sessions.slice(0, 1))(sessions[1], 'walk'), null);
  const week = weeklySets(sessions, {}, Date.parse(NOW), null);
  assert.deepEqual(week.unknown, []);
  assert.equal(muscleInfo(sessions, {}, Date.parse(NOW), null, 'Quadrizeps').exercises.length, 1);
});

test('the AI gets walks in words, is never asked to change them, and a change is dropped', () => {
  const plan = withWalk(30);
  const sessions = [1, 2, 3, 4].map((day) => trained(plan, day, { squat: [[40, 8]], walk: [[5.5, 30]] }));
  const prompt = summaryPrompt({ plan, sessions }, 's4');
  const part = prompt.slice(prompt.indexOf('### 2. Gehen'));
  assert.match(part, /Dieses Mal: 30 Min\. · Stufe 5,5/);
  assert.doesNotMatch(part, /Plan:|Vorschlag für|Ziel:|RIR/);
  for (const kind of ['sets', 'rest', 'range']) {
    assert.equal(checkChange({ kind, exercise: 2, value: kind === 'sets' ? 2 : 40, to: 40 }, { plan, sessions }, 's4'), null);
  }
  const kept = { ...sessions[3], ai: { change: { exerciseId: 'walk', kind: 'sets', value: 2 } } };
  assert.equal(adviceOf({ plan, sessions: [...sessions.slice(0, 3), kept] }, kept), null);
  const report = aiReport({ plan, sessions }, NOW);
  assert.match(report, /- Gehen \(Laufband\): 4 Trainings, .*zuletzt 30 Min\. · Stufe 5,5\n/);
  assert.match(report, /reps, seconds, minutes/);
  assert.match(report, /"metric":"minutes"/);
});

test('the editor: a new walk, turning an exercise into one, its row, the library', () => {
  const made = newExercise({ name: 'Gehen', loadType: 'bodyweight', metric: 'minutes' }, []);
  assert.deepEqual(made, { ...CARDIO, id: 'gehen', name: 'Gehen', progression: 'dynamic', warmup: [], sets: [{}], note: '' });
  assert.equal(slotText(made, null), '30 Min.');
  const plan = planOf([squat()]);
  const changed = updateExercise(plan, 'squat', CARDIO, []);
  assert.equal(changed.exercises[0].metric, 'minutes');
  assert.ok(F.validatePlan(changed).ok);
  const sessions = [trained(withWalk(25), 2, { walk: [[5, 20]] })];
  assert.equal(canChangeKind(sessions, 'walk'), false);
  const [{ exercise }] = library(null, sessions).filter((i) => i.exercise.id === 'walk');
  assert.deepEqual([exercise.metric, exercise.range, exercise.restSeconds], ['minutes', [25, 25], 0]);
});
