import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as F from '../formats.js';
import { createSession, finishSession } from '../logic.js';

const raw = () => JSON.parse(readFileSync(new URL('../demo-plan.json', import.meta.url)));
const plan = () => F.validatePlan(raw()).plan;

const active = () => ({
  session: createSession(plan(), 'demo-lang', [], { id: 's1', now: '2030-01-01T18:00:00.000Z', bodyweight: 75 }),
});
const finished = () => {
  const s = active().session;
  for (const b of s.blocks) for (const { entry } of b.slots) for (const set of entry.sets) set.done = true;
  return finishSession(s, '2030-01-01T18:58:00.000Z');
};
const backup = () => structuredClone(F.createBackup(
  { plan: plan(), sessions: [finished()], active: active() }, '2030-01-02T00:00:00.000Z'));

test('validatePlan fills defaults, copies and ignores unknown fields', () => {
  const input = {
    schemaVersion: 1, name: 'P', junk: 1,
    exercises: [{ id: 'a', name: 'A', range: [5, 5], sets: [{}], junk: 2 }],
    routines: [{ id: 'r', name: 'R', blocks: [{ slots: [{ exerciseId: 'a' }] }] }],
  };
  const { ok, plan: p } = F.validatePlan(input);
  assert.ok(ok);
  assert.deepEqual(p.exercises[0], {
    id: 'a', name: 'A', loadType: 'external', metric: 'reps', progression: 'classic', range: [5, 5],
    restSeconds: 120, startWeight: 0, weightStep: null, weights: null, warmup: [], sets: [{}], note: '',
  });
  assert.deepEqual(p.routines[0].blocks[0].slots[0], { exerciseId: 'a', alternatives: [], setCount: null });
  assert.ok(!('junk' in p));
  assert.notEqual(p.exercises[0].range, input.exercises[0].range);
  assert.deepEqual(F.validatePlan(p).plan, p);
});

test('validatePlan: warm-up is a number of sets, older lists count by their length', () => {
  const read = (warmup) => {
    const input = raw();
    input.exercises[0].warmup = warmup;
    return F.validatePlan(input).plan.exercises[0].warmup;
  };
  assert.deepEqual(read(0), []);
  assert.deepEqual(read(3), [{}, {}, {}]);
  assert.deepEqual(read([{ weight: 10, reps: 8 }, { weight: 15, reps: 5 }]), [{}, {}]);
  assert.equal(read(Array.from({ length: 7 }, () => ({}))).length, 7);
});

test('validatePlan rejects malformed input with located German messages', () => {
  for (const bad of [null, undefined, [], 5, 'x', {}, { exercises: {}, routines: null }]) {
    const result = F.validatePlan(bad);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length > 0);
  }
  const mutations = [
    (p) => { p.schemaVersion = 2; },
    (p) => { p.name = ''; },
    (p) => { p.exercises[1].id = p.exercises[0].id; },
    (p) => { p.exercises[0].id = '__proto__'; },
    (p) => { p.exercises[0] = null; },
    (p) => { p.exercises[0].loadType = 'toString'; },
    (p) => { p.exercises[0].metric = ['reps']; },
    (p) => { p.exercises[0].range = [10, 6]; },
    (p) => { p.exercises[0].range = ['6', '10']; },
    (p) => { p.exercises[0].sets = []; },
    (p) => { p.exercises[0].sets = [null]; },
    (p) => { p.exercises[0].weightStep = 0; },
    (p) => { p.exercises[2].weights = [10, 10]; },
    (p) => { p.exercises[2].weights = [0, 10]; },
    (p) => { p.exercises[2].weights = '10'; },
    (p) => { p.exercises[0].note = 'x'.repeat(1001); },
    (p) => { p.exercises[0].warmup = 6; },
    (p) => { p.exercises[0].warmup = -1; },
    (p) => { p.exercises[0].warmup = 1.5; },
    (p) => { p.exercises[0].warmup = [null]; },
    (p) => { p.routines[1].id = p.routines[0].id; },
    (p) => { p.routines[0].blocks = []; },
    (p) => { p.routines[0].blocks[0].slots[0].exerciseId = 'weg'; },
    (p) => { p.routines[0].blocks[0].slots[0].alternatives = ['constructor']; },
    (p) => { p.routines[0].blocks[0].slots[0].setCount = 0; },
  ];
  for (const mutate of mutations) {
    const input = raw();
    mutate(input);
    const result = F.validatePlan(input);
    assert.equal(result.ok, false, String(mutate));
    assert.match(result.errors[0], /^(Plan|Übung|Routine)/);
  }
});

test('backup round trip through JSON', () => {
  const original = backup();
  assert.equal(original.type, 'workout-tracker-backup');
  const result = F.validateBackup(JSON.parse(JSON.stringify(original)));
  assert.deepEqual(result.errors, undefined);
  const { type, schemaVersion, createdAt, planNotes, ...data } = original;
  assert.equal(planNotes, true);
  assert.deepEqual(result.data, data);
  const empty = F.validateBackup(F.createBackup({ plan: null, sessions: [], active: null }, 'x'));
  // Older backups also hold settings, which no longer exist.
  assert.equal(F.validateBackup({ ...backup(), settings: { sound: true } }).ok, true);
  assert.deepEqual(empty.data, { plan: null, sessions: [], active: null });
});

test('validateBackup rejects broken data and never throws', () => {
  for (const bad of [null, [], 1, 'x', {}, { type: 'workout-tracker-backup' }, JSON.parse('{"__proto__":{}}')]) {
    assert.equal(F.validateBackup(bad).ok, false);
  }
  const set = (b) => b.sessions[0].blocks[0].slots[0].entry.sets[0];
  const mutations = [
    (b) => { b.sessions = {}; },
    (b) => { b.sessions = [null]; },
    (b) => { b.sessions.push(b.sessions[0]); },
    (b) => { b.sessions[0].startedAt = 'gestern'; },
    (b) => { b.sessions[0].blocks = [null]; },
    (b) => { b.sessions[0].blocks[0].slots[0].options = []; },
    (b) => { b.sessions[0].blocks[0].slots[0].entry = []; },
    (b) => { b.sessions[0].blocks[0].slots[0].entry.loadType = 'constructor'; },
    (b) => { b.sessions[0].blocks[0].slots[0].entry.range = [1]; },
    (b) => { set(b).weight = '10'; },
    (b) => { set(b).rir = 3; },
    (b) => { set(b).action = 'x'; },
    (b) => { set(b).previous = 5; },
    (b) => { b.plan.routines[0].blocks[0].slots[0].exerciseId = 'weg'; },
    (b) => { b.active = {}; },
  ];
  for (const mutate of mutations) {
    const input = backup();
    mutate(input);
    const result = F.validateBackup(input);
    assert.equal(result.ok, false, String(mutate));
    assert.equal(typeof result.errors[0], 'string');
  }
});

test('validateBackup drops alternatives the plan does not know from the active session', () => {
  const input = backup();
  input.active.session.blocks[0].slots[0].options.push('weg');
  const { data } = F.validateBackup(input);
  assert.deepEqual(data.active.session.blocks[0].slots[0].options, ['demo-kniebeuge', 'demo-beinpresse']);
});

const csvSession = (day, o = {}, entry = {}) => ({
  id: `id${day}`, startedAt: new Date(2030, 0, day, 18, 5).toISOString(), endedAt: new Date(2030, 0, day, 19, 3).toISOString(),
  routineName: 'Ganzkörper', bodyweight: 75,
  blocks: [{ slots: [{ entry: {
    exerciseId: 'press', exerciseName: 'Presse', loadType: 'external', metric: 'reps', note: '',
    sets: [
      { type: 'warmup', weight: 10, value: 5, rir: null, done: true },
      { type: 'work', weight: 1.25, value: 11, rir: 0, done: true },
      { type: 'work', weight: 20, value: 9, rir: null, done: false },
    ], ...entry,
  } }] }], ...o,
});

test('CSV: BOM, header, CRLF, decimal commas, oldest first, separate set numbers', () => {
  const csv = F.sessionsToCsv([csvSession(2, { bodyweight: null, endedAt: null }), csvSession(1)]);
  assert.equal(csv[0], '\uFEFF');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], 'session_id;date;start;duration_min;routine;bodyweight_kg;block;exercise_id;exercise;load_type;set_no;set_type;weight_kg;reps;seconds;rir;note;minutes;speed_level');
  assert.equal(lines[1], 'id1;2030-01-01;18:05;58;Ganzkörper;75,0;1;press;Presse;external;1;warmup;10,0;5;;;;;');
  assert.equal(lines[2], 'id1;2030-01-01;18:05;58;Ganzkörper;75,0;1;press;Presse;external;1;work;1,25;11;;0;;;');
  assert.equal(lines[3], 'id2;2030-01-02;18:05;;Ganzkörper;;1;press;Presse;external;1;warmup;10,0;5;;;;;');
  assert.equal(lines.length, 6);
  assert.equal(lines[5], '');
});

test('CSV: quoting, formula guard, seconds column', () => {
  const csv = F.sessionsToCsv([csvSession(1, { routineName: '=SUMME(A1)' },
    { exerciseName: 'A;"B"', note: '+1\r\nzwei', metric: 'seconds' })]);
  assert.ok(csv.includes(";'=SUMME(A1);"));
  assert.ok(csv.includes(';"A;""B""";'));
  assert.ok(csv.includes(';10,0;;5;;"\'+1\r\nzwei";;'));
  for (const start of ['-', '@']) {
    assert.ok(F.sessionsToCsv([csvSession(1, {}, { note: `${start}x` })]).includes(`;'${start}x;;\r\n`));
  }
});

test('filenames use the local date', () => {
  const late = new Date(2030, 0, 5, 23, 59);
  assert.equal(F.backupFilename(late), 'workout-backup-2030-01-05.json');
  assert.equal(F.csvFilename(late), 'workout-log-2030-01-05.csv');
});

test('validatePlan: sets is a count, the older list form still works', () => {
  const plan = (sets) => F.validatePlan({
    schemaVersion: 1, name: 'P', exercises: [{ id: 'a', name: 'A', range: [5, 8], sets }],
    routines: [{ id: 'r', name: 'R', blocks: [{ slots: [{ exerciseId: 'a' }] }] }],
  });
  for (const sets of [3, [{ targetRir: [1, 2] }, {}, {}]]) assert.deepEqual(plan(sets).plan.exercises[0].sets, [{}, {}, {}]);
  for (const sets of [0, 21, 1.5, '3', [], null, undefined]) assert.equal(plan(sets).ok, false);
});

test('validateHistory takes sessions only, and a history file cannot be restored as a backup', () => {
  const input = backup();
  const result = F.validateHistory(input);
  assert.deepEqual(result, { ok: true, sessions: F.validateBackup(input).data.sessions });
  assert.ok(result.sessions.length > 0);
  const file = { type: 'workout-tracker-history', schemaVersion: 1, sessions: input.sessions };
  assert.deepEqual(F.validateHistory(file), result);
  assert.equal(F.validateBackup(file).ok, false);
  for (const bad of [null, [], {}, { ...file, sessions: [{}] }, { ...file, sessions: undefined }]) {
    assert.equal(F.validateHistory(bad).ok, false);
  }
});

test('backups carry the muscle choice and reject unknown names and reserved ids', () => {
  const muscles = { 'demo-kniebeuge': { primary: ['Quadrizeps'], secondary: ['Gesäß'] }, leer: { primary: [], secondary: [] } };
  const file = () => JSON.parse(JSON.stringify(F.createBackup({ plan: null, sessions: [], active: null, muscles }, 'x')));
  assert.deepEqual(F.validateBackup(file()).data.muscles, muscles);
  assert.ok(!('muscles' in F.validateBackup({ ...file(), muscles: undefined }).data));
  const good = { primary: [], secondary: [] };
  for (const bad of [
    [], 'x', { a: null }, { a: {} }, { a: { primary: ['Schultern'], secondary: [] } }, { a: { primary: 'Brust', secondary: [] } },
    { a: { primary: ['Brust'], secondary: ['Brust'] } }, JSON.parse(`{"__proto__":${JSON.stringify(good)}}`),
    { constructor: good }, { '': good },
  ]) {
    assert.equal(F.validateBackup({ ...file(), muscles: bad }).ok, false, JSON.stringify(bad));
  }
  assert.equal(F.validateHistory({ ...file(), muscles: 'kaputt' }).ok, true);
});

test('backups keep every reason for a suggestion, older and newer ones', () => {
  for (const action of ['repeat', 'reps-first', 'after-break', 'after-long-break', 'adapted']) {
    const data = backup();
    data.active.session.blocks[0].slots[0].entry.sets[0].action = action;
    const result = F.validateBackup(data);
    assert.ok(result.ok, action);
    assert.equal(result.data.active.session.blocks[0].slots[0].entry.sets[0].action, action);
  }
});

test('the AI summary goes into backup and history file; anything else is dropped', () => {
  const ai = { strong: 'Gut.', watch: 'Nichts.', next: 'Weiter.', model: 'Gemini Test' };
  const original = backup();
  original.sessions[0].ai = ai;
  const read = (change) => {
    const raw = JSON.parse(JSON.stringify(original));
    change?.(raw.sessions[0]);
    return F.validateBackup(raw).data.sessions[0];
  };
  assert.deepEqual(read().ai, ai);
  assert.deepEqual(read((s) => { s.ai.more = 1; }).ai, ai);
  assert.deepEqual(F.validateHistory(JSON.parse(JSON.stringify(original))).sessions[0].ai, ai);
  for (const bad of [null, 'x', [], {}, { ...ai, next: 3 }, { ...ai, strong: '' }, { ...ai, watch: 'x'.repeat(1001) },
    { ...ai, model: undefined }]) {
    assert.ok(!('ai' in read((s) => { s.ai = bad; })), JSON.stringify(bad));
  }
  assert.ok(!('ai' in F.validateBackup(backup()).data.sessions[0]), 'no key in older files');
  for (const change of [{ exerciseId: 'a', kind: 'rest', value: 150 }, { exerciseId: 'a', kind: 'range', value: 6, to: 10 }]) {
    assert.deepEqual(read((s) => { s.ai.change = change; }).ai, { ...ai, change });
  }
  for (const change of [null, 'x', { kind: 'rest', value: 150 }, { exerciseId: 'a', kind: 'weight', value: 1 },
    { exerciseId: 'a', kind: 'sets', value: 2.5 }, { exerciseId: 'a', kind: 'range', value: 6 }]) {
    assert.deepEqual(read((s) => { s.ai.change = change; }).ai, ai, JSON.stringify(change));
  }
});

test('the time a training was cut to survives finishing, backup, restore and history; anything else is dropped', () => {
  const cut = createSession(plan(), 'demo-lang', [], { id: 's2', now: '2030-01-03T18:00:00.000Z', minutes: 40 });
  assert.equal(cut.minutes, 40);
  assert.equal(finishSession(cut, '2030-01-03T18:40:00.000Z').minutes, 40);
  const file = () => JSON.parse(JSON.stringify(F.createBackup(
    { plan: plan(), sessions: [{ ...finished(), minutes: 45 }], active: { session: cut } }, 'x')));
  const { data } = F.validateBackup(file());
  assert.equal(data.sessions[0].minutes, 45);
  assert.equal(data.active.session.minutes, 40);
  assert.equal(F.validateHistory(file()).sessions[0].minutes, 45);
  for (const bad of [null, '40', 14, 181, 40.5]) {
    const broken = file();
    broken.sessions[0].minutes = bad;
    assert.ok(!('minutes' in F.validateBackup(broken).data.sessions[0]), JSON.stringify(bad));
  }
  assert.ok(!('minutes' in F.validateBackup(backup()).data.sessions[0]), 'no key in older files');
});

const noted = (id, day, note, exerciseId = 'demo-kniebeuge') => ({
  id, startedAt: new Date(2030, 0, day).toISOString(), blocks: [{ slots: [{ entry: { exerciseId, note } }] }],
});
const noteOf = (plan, id = 'demo-kniebeuge') => plan.exercises.find((e) => e.id === id).note;

test('takeNotes: the newest note of each exercise, if it has one; the running workout is the newest', () => {
  const plan = backup().plan;
  plan.exercises.forEach((e) => { e.note = 'Plan'; });
  const sessions = [noted('a', 1, 'alt'), noted('b', 2, 'neu'), noted('c', 1, 'x', 'demo-plank'), noted('d', 2, '  ', 'demo-plank')];
  const taken = F.takeNotes(plan, sessions);
  assert.deepEqual([noteOf(taken), noteOf(taken, 'demo-plank'), noteOf(plan)], ['neu', 'Plan', 'Plan']);
  assert.equal(noteOf(F.takeNotes(plan, sessions, { session: noted('e', 3, 'läuft') })), 'läuft');
  assert.equal(noteOf(F.takeNotes(plan, [noted('a', 1, 'y'.repeat(2000))])).length, F.LIMITS.note);
  assert.equal(F.takeNotes(plan, []), plan);
  assert.equal(F.takeNotes(taken, sessions), taken, 'nothing left to take');
  assert.equal(F.takeNotes(null, sessions), null);
});

test('validateBackup takes the notes of the trainings into the plan of an older backup only', () => {
  const input = backup();
  input.sessions[0].blocks[0].slots[0].entry.note = 'aus dem Training';
  input.active = null;
  const id = input.sessions[0].blocks[0].slots[0].entry.exerciseId;
  const restored = (raw) => noteOf(F.validateBackup(raw).data.plan, id);
  assert.equal(restored(input), noteOf(input.plan, id), 'made by this version: the plan is right');
  delete input.planNotes;
  assert.equal(restored(input), 'aus dem Training');
});
