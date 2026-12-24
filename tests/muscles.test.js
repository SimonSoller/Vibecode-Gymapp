import test from 'node:test';
import assert from 'node:assert/strict';
import { AREA, AREAS, MUSCLES, level, muscleInfo, musclesOf, roleLevels, weeklySets } from '../muscles.js';
import { bodyParts, SIDES } from '../ui/body.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const primary = (name) => musclesOf('x', name)?.primary.join() ?? null;

test('exercise names are recognised in German and English', () => {
  const expected = {
    Latissimus: ['Latzug', 'Latziehen', 'Lat Pulldown (Cable)', 'Klimmzüge', 'Pull Up', 'Chin-Up', 'Straight Arm Pushdown', 'Überzüge'],
    'Oberer Rücken': ['Rudern sitzend (Maschine)', 'Seated Cable Row', 'T-Bar Rows', 'Chest Supported Incline Row', 'Shrugs', 'Schulterheben'],
    'Unterer Rücken': ['Hyperextensions', 'Back Extension', 'Rückenstrecker', 'Good Morning'],
    Brust: ['Bankdrücken', 'Schrägbankdrücken', 'Bench Press (Barbell)', 'Brustpresse', 'Butterfly', 'Cable Fly', 'Fliegende', 'Liegestütze', 'Push Up', 'Chest Dip'],
    Bauch: ['Crunch', 'Sit-ups', 'Plank', 'Unterarmstütz', 'Beinheben hängend', 'Hanging Leg Raise', 'Hanging Knee Raise'],
    'Vordere Schulter': ['Frontheben', 'Front Raise', 'Schulterdrücken', 'Schulterpresse', 'Overhead Press', 'Arnold Press'],
    'Seitliche Schulter': ['Seitheben', 'Lateral Raise', 'Upright Row', 'Aufrechtes Rudern'],
    'Hintere Schulter': ['Face Pull', 'Butterfly reverse', 'Reverse Butterfly', 'Rear Delt Fly', 'Reverse Fly', 'Reverse Fliegende', 'Vorgebeugtes Seitheben'],
    Bizeps: ['Bizepscurls', 'Hammercurls', 'Preacher Curl', 'Schrägbank Curls'],
    Unterarme: ['Reverse Curl', 'Wrist Curl', 'Handgelenkcurls', 'Farmer’s Walk', 'Farmers Carry'],
    'Seitlicher Bauch': ['Side Plank', 'Seitlicher Unterarmstütz', 'Seitstütz', 'Side Bend', 'Seitbeugen', 'Russian Twist', 'Woodchopper'],
    Trizeps: ['Trizepsdrücken', 'Triceps Pushdown', 'Trizeps Pulldown', 'Enges Bankdrücken', 'Bankdrücken eng', 'Close Grip Bench Press',
      'Dips', 'Bench Dips', 'Trizepsdips', 'Skullcrusher', 'Trizeps Kickback', 'Trizepsstrecken über Kopf'],
    Quadrizeps: ['Kniebeuge', 'Back Squat', 'Beinpresse', 'Leg Press', 'Ausfallschritte', 'Walking Lunge', 'Beinstrecker', 'Leg Extension', 'Step-Ups'],
    Beinbeuger: ['Beinbeuger liegend', 'Leg Curl', 'Beincurl', 'Nordic Hamstring Curl', 'Kreuzheben', 'Romanian Deadlift', 'RDL'],
    Gesäß: ['Hip Thrust (Bench)', 'Glute Kickback', 'Abduktion (Maschine)', 'Hip Abduction', 'Seitliches Beinheben', 'Cable Pull Through'],
    Waden: ['Wadenheben an der Beinpresse', 'Calf Press on Leg Press', 'Standing Calf Raise'],
    Adduktoren: ['Adduktoren (Maschine)', 'Hip Adduction'],
  };
  assert.deepEqual(Object.keys(expected).sort(), [...MUSCLES].sort());
  for (const [muscle, names] of Object.entries(expected)) {
    for (const name of names) assert.equal(primary(name), muscle, name);
  }
  for (const name of ['Laufband', 'toString', '']) assert.equal(primary(name), null, name);
});

test('secondary muscles name the part of the shoulder', () => {
  const secondary = (name) => musclesOf('x', name).secondary;
  assert.deepEqual(secondary('Schulterdrücken'), ['Seitliche Schulter', 'Trizeps']);
  assert.deepEqual(secondary('Bankdrücken'), ['Trizeps', 'Vordere Schulter']);
  assert.deepEqual(secondary('Dips'), ['Brust', 'Vordere Schulter']);
  assert.deepEqual(secondary('Rudern'), ['Latissimus', 'Bizeps', 'Hintere Schulter', 'Unterarme']);
  assert.deepEqual(secondary('Upright Row'), ['Oberer Rücken']);
  assert.deepEqual(secondary('Face Pull'), ['Oberer Rücken']);
  assert.deepEqual(secondary('Crunch'), ['Seitlicher Bauch']);
  assert.deepEqual(secondary('Sit-ups'), ['Seitlicher Bauch']);
  for (const name of ['Klimmzug', 'Latzug', 'Kreuzheben', 'Bizepscurls']) assert.ok(secondary(name).includes('Unterarme'), name);
});

test('glute ham raise is a hip movement, the nordic curl a knee curl', () => {
  assert.deepEqual(musclesOf('x', 'Glute Ham Raise'), { primary: ['Gesäß'], secondary: ['Beinbeuger', 'Unterer Rücken'] });
  assert.deepEqual(musclesOf('x', 'Nordic Hamstring Curl'), { primary: ['Beinbeuger'], secondary: ['Gesäß', 'Unterer Rücken'] });
});

test('every muscle has an area, and an override of the exercise wins', () => {
  assert.deepEqual(AREAS, ['Rücken', 'Brust', 'Rumpf', 'Schultern', 'Arme', 'Beine']);
  assert.ok(MUSCLES.every((m) => AREAS.includes(AREA[m])));
  const own = { primary: ['Waden'], secondary: [] };
  assert.deepEqual(musclesOf('a', 'Bankdrücken', { a: own }), own);
  assert.deepEqual(musclesOf('a', 'Irgendwas', { a: own }), own);
  assert.equal(primary('Bankdrücken'), 'Brust');
  assert.equal(musclesOf('constructor', 'Irgendwas', {}), null);
});

const NOW = Date.UTC(2030, 5, 1);
/** A session `ago` days before NOW with `sets` done work sets per exercise name. */
const session = (ago, exercises, set = {}) => ({
  id: `s${ago}`, startedAt: new Date(NOW - ago * 86400000).toISOString(),
  blocks: [{ slots: Object.entries(exercises).map(([name, sets]) => ({ entry: {
    exerciseId: name, exerciseName: name,
    sets: Array.from({ length: sets }, () => ({ type: 'work', weight: 10, value: 8, done: true, ...set })),
  } })) }],
});

test('weeklySets counts secondary muscles half and each area once', () => {
  const { current, previous, unknown } = weeklySets([session(100, {}), session(1, { Rudern: 4 })], {}, NOW, 28);
  near(current.muscles['Oberer Rücken'], 1);
  near(current.muscles.Latissimus, 0.5);
  near(current.muscles['Hintere Schulter'], 0.5);
  near(current.areas.Rücken, 1);
  near(current.areas.Arme, 0.5);
  near(current.areas.Schultern, 0.5);
  near(current.areas.Brust, 0);
  assert.equal(previous, null);
  assert.deepEqual(unknown, []);
  // Front 1 and side 0.5 are one shoulder set, not one and a half.
  near(weeklySets([session(1, { Schulterdrücken: 4 })], {}, NOW, 28).current.areas.Schultern, 4);
});

test('weeklySets separates the period and the equally long one before', () => {
  const list = [session(200, { Crunch: 26 }), session(40, { Crunch: 8 }), session(2, { Crunch: 4 })];
  const month = weeklySets(list, {}, NOW, 28);
  near(month.current.areas.Rumpf, 1);
  near(month.previous.areas.Rumpf, 2);
  const quarter = weeklySets(list, {}, NOW, 91);
  near(quarter.current.areas.Rumpf, 12 / 13);
  // Nothing was trained 91 to 182 days ago.
  assert.equal(quarter.previous, null);
  const all = weeklySets(list, {}, NOW, null);
  near(all.current.areas.Rumpf, 38 / (200 / 7));
  assert.equal(all.previous, null);
});

test('a short history is divided by the weeks since the first training', () => {
  near(weeklySets([session(14, { Crunch: 4 })], {}, NOW, 28).current.areas.Rumpf, 2);
  near(weeklySets([session(14, { Crunch: 4 })], {}, NOW, null).current.areas.Rumpf, 2);
  near(weeklySets([session(0, { Crunch: 4 })], {}, NOW, 91).current.areas.Rumpf, 4);
  // The earlier period is shortened the same way.
  near(weeklySets([session(42, { Crunch: 4 }), session(1, { Crunch: 4 })], {}, NOW, 28).previous.areas.Rumpf, 2);
});

test('only done work sets count; unknown names are listed, overrides apply', () => {
  for (const set of [{ type: 'warmup' }, { done: false }, { value: 0 }]) {
    const none = weeklySets([session(1, { Crunch: 3, Laufband: 2 }, set)], {}, NOW, 28);
    assert.equal(none.current.areas.Rumpf, 0);
    assert.deepEqual(none.unknown, []);
  }
  const list = [session(1, { Laufband: 2 }), session(8, { Laufband: 2 }), session(60, { Alt: 1 })];
  assert.deepEqual(weeklySets(list, {}, NOW, 28).unknown, [{ id: 'Laufband', name: 'Laufband' }]);
  const own = weeklySets(list, { Laufband: { primary: ['Waden'], secondary: [] } }, NOW, 28);
  assert.ok(own.current.muscles.Waden > 0);
  assert.deepEqual(own.unknown, []);
  assert.deepEqual(weeklySets([], {}, NOW, 28).unknown, []);
});

test('levels of the figure are quarters of the most trained muscle', () => {
  const of = (max, values) => values.map((v) => level(v, max));
  assert.deepEqual(of(8, [0, 0.001, 2, 2.01, 4, 4.01, 6, 6.01, 8]), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
  // 0.1 + 0.2 is a hair above 0.3, a quarter step of 0.4 or 1.2: still on the border.
  assert.equal(level(0.1 + 0.2, 0.4), 3);
  assert.equal(level(0.1 + 0.2, 1.2), 1);
  for (const max of [0.02, 0.3, 1, 30]) assert.equal(level(max, max), 4, `${max}`);
  assert.equal(level(1e-12, 30), 1);
  assert.equal(level(0, 0), 0);
  assert.equal(level(1, 0), 0);
});

test('muscleInfo gives the last training ever and the exercises of the period, most sets first', () => {
  const list = [session(3, { Latzug: 2, Rudern: 3 }), session(50, { Klimmzug: 9 }), session(10, { Latzug: 2 })];
  const month = muscleInfo(list, {}, NOW, 28, 'Latissimus');
  assert.equal(month.last, list[0].startedAt);
  assert.deepEqual(month.exercises.map((e) => [e.name, e.sets]), [['Latzug', 4], ['Rudern', 3]]);
  assert.equal(muscleInfo(list, {}, NOW, null, 'Latissimus').exercises[0].name, 'Klimmzug');
  const old = muscleInfo([session(50, { Crunch: 1 })], {}, NOW, 28, 'Bauch');
  assert.deepEqual(old, { last: new Date(NOW - 50 * 86400000).toISOString(), exercises: [] });
  assert.deepEqual(muscleInfo(list, {}, NOW, 28, 'Waden'), { last: null, exercises: [] });
  assert.deepEqual(muscleInfo([session(1, { Crunch: 1 }, { done: false })], {}, NOW, 28, 'Bauch'), { last: null, exercises: [] });
  const own = { Latzug: { primary: ['Waden'], secondary: [] } };
  assert.equal(muscleInfo(list, own, NOW, 28, 'Waden').exercises[0].sets, 4);
});

test('roleLevels: primary in any exercise wins over secondary', () => {
  const levels = roleLevels([{ id: 'a', name: 'Bankdrücken' }, { id: 'b', name: 'Trizepsdrücken' }, { id: 'c', name: 'Laufband' }], {});
  assert.deepEqual(levels, { Brust: 4, Trizeps: 4, 'Vordere Schulter': 2 });
  assert.deepEqual(roleLevels([{ id: 'c', name: 'Laufband' }], {}), {});
});

test('the figure shows exactly the muscles of muscles.js', () => {
  const used = new Set(SIDES.flatMap((side) => bodyParts(side)).map((p) => p.muscle).filter(Boolean));
  assert.deepEqual([...used].sort(), [...MUSCLES].sort());
});

test('decomposed umlauts are recognised like composed ones', () => {
  const name = 'Rückenstrecker';
  assert.deepEqual(musclesOf('x', name.normalize('NFD')), musclesOf('x', name));
  assert.ok(musclesOf('x', name.normalize('NFD')));
});
