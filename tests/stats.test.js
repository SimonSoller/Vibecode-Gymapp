import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBodyweight, parseDuration } from '../logic.js';
import * as S from '../stats.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
/** Sets are [weight, value]; day counts from 1 January 2030. */
const session = (day, sets, { bodyweight = null, loadType = 'external', metric = 'reps', id = 'x', type = 'work', done = true } = {}) => ({
  id: `s${day}`, startedAt: new Date(Date.UTC(2030, 0, day, 10)).toISOString(), bodyweight,
  blocks: [{ slots: [{ entry: { exerciseId: id, exerciseName: id.toUpperCase(), loadType, metric,
    sets: sets.map(([weight, value]) => ({ type, weight, value, rir: null, done })) } }] }],
});
const one = (sessions) => S.exerciseStats(sessions)[0];

test('each session is evaluated with its own bodyweight', () => {
  const o = (bodyweight) => ({ bodyweight, loadType: 'assisted' });
  const { points } = one([session(1, [[20, 10]], o(80)), session(8, [[20, 10]], o(84)), session(15, [[20, 10]], o(76))]);
  assert.deepEqual(points.map((p) => p.values.volume), [600, 640, 560]);
  near(points[0].values.e1rm, 80);
  // Later changes of bodyweight leave earlier trainings alone.
  const more = one([session(1, [[20, 10]], o(80)), session(22, [[20, 10]], o(100))]);
  assert.equal(more.points[0].values.volume, 600);
});

test('missing bodyweight: last known before, else first after, else unknown', () => {
  const list = [session(1, []), session(2, [], { bodyweight: 80 }), session(3, []), session(4, [], { bodyweight: 82 }), session(5, [])];
  assert.deepEqual([...S.bodyweights([...list].reverse()).values()].map((b) => [b.value, b.own]),
    [[80, false], [80, true], [80, false], [82, true], [82, false]]);
  const unknown = one([session(1, [[20, 8]], { loadType: 'assisted' }), session(2, [[15, 8]], { loadType: 'assisted' })]);
  assert.deepEqual(unknown.metrics, ['reps', 'weight']);
  assert.equal(unknown.records.weight.value, -15);
});

test('loads: external, added and assisted, never negative', () => {
  assert.equal(S.effectiveLoad('external', 50, null), 50);
  assert.equal(S.effectiveLoad('bodyweight', 5, 80), 85);
  assert.equal(S.effectiveLoad('assisted', 20, 80), 60);
  assert.equal(S.effectiveLoad('assisted', 90, 80), 0);
  assert.equal(S.effectiveLoad('assisted', 20, null), null);
  near(S.estimate1RM(100, 1), 100);
  near(S.estimate1RM(90, 10), 120);
});

test('bodyweight share by name: German and English, the first match wins', () => {
  const shares = {
    Knieliegestütz: 0.5, 'Liegestütz auf den Knien': 0.5, 'Knee Push-up': 0.5,
    Liegestütz: 0.65, 'Push-up': 0.65, 'push up': 0.65, Pushups: 0.65,
    Hyperextension: 0.6, '45° Back Extension': 0.6, Rückenstrecker: 0.6, 'Sit-up': 0.6, Crunch: 0.6,
    'Glute Ham Raise': 0.6, 'Nordic Hamstring Curl': 0.9,
    Klimmzug: 1, Dips: 1, Kniebeuge: 1, Bankdrücken: 1, 'Triceps Pushdown': 1,
  };
  for (const [name, share] of Object.entries(shares)) assert.equal(S.bodyweightShare(name), share, name);
});

const named = (name, made) => {
  made.blocks[0].slots[0].entry.exerciseName = name;
  return made;
};

test('only the moved share of the bodyweight counts', () => {
  near(S.effectiveLoad('bodyweight', 5, 80, 0.6), 53);
  near(S.effectiveLoad('assisted', 8, 80, 0.6), 40);
  assert.equal(S.effectiveLoad('assisted', 60, 80, 0.6), 0);
  assert.equal(S.effectiveLoad('external', 50, 80, 0.6), 50);
  const of = (loadType, weight) => one([named('Hyperextension', session(1, [[weight, 10]], { bodyweight: 80, loadType }))]);
  const added = of('bodyweight', 12);
  assert.equal(added.bodyweightShare, 0.6);
  near(added.points[0].values.e1rm, 80); // 48 + 12 kg
  near(added.points[0].values.volume, 600);
  near(of('assisted', 18).points[0].values.volume, 300);
  assert.equal(of('external', 20).points[0].values.volume, 200);
});

test('a renamed exercise uses the share of its latest name in every training', () => {
  const o = { bodyweight: 80, loadType: 'bodyweight' };
  const first = named('Rumpfheben', session(1, [[0, 10]], o));
  const second = named('Hyperextension', session(8, [[0, 10]], o));
  const s = one([second, first]);
  assert.deepEqual(s.points.map((p) => Math.round(p.values.volume)), [480, 480]);
  assert.equal(s.trend.percent, 0);
  assert.equal(S.sessionSummary([first, second], 's8').exercises[0].percent, 0);
});

test('only done work sets count, the best set is the strongest', () => {
  assert.deepEqual(S.exerciseStats([session(1, [[50, 5]], { type: 'warmup' }), session(2, [[50, 5]], { done: false }), session(3, [[50, 0]])]), []);
  const point = one([session(1, [[50, 6], [45, 12], [50, 5]])]).points[0];
  assert.deepEqual([point.best.weight, point.best.value], [45, 12]);
  assert.equal(point.values.weight, 50);
  assert.equal(point.values.volume, 300 + 540 + 250);
});

test('records mark real improvements, not the first training or a tie', () => {
  const s = one([session(1, [[50, 10]]), session(8, [[50, 10]]), session(15, [[50, 11]]), session(22, [[55, 6]])]);
  assert.deepEqual(s.points.map((p) => p.records), [[], [], ['e1rm', 'volume'], ['weight']]);
  assert.equal(s.records.weight.startedAt, s.points[3].startedAt);
  assert.equal(s.records.volume.value, 550);
});

test('trend looks back 4 trainings', () => {
  const run = (...reps) => one(reps.map((r, i) => session(1 + i * 7, [[30, r]])));
  assert.equal(run(10).trend, null);
  assert.deepEqual(run(15, 15, 18).trend, { percent: 7, direction: 1 }); // 45 -> 48
  assert.equal(run(1, 10, 10, 10, 10, 10).trend.direction, 0);
});

test('stagnation needs 4 trainings and 28 days without a new best', () => {
  /** Trainings as [day, reps]. */
  const stagnating = (...list) => one(list.map(([day, r]) => session(day, [[30, r]]))).stagnating;
  assert.equal(stagnating([1, 10], [3, 9], [5, 9], [8, 9], [10, 9], [28, 9]), false); // 27 days
  assert.equal(stagnating([1, 10], [8, 9], [15, 9], [22, 9], [29, 9]), true); // exactly 28 days, 4 trainings
  assert.equal(stagnating([1, 10], [15, 9], [29, 9], [43, 9]), false); // only 3 trainings since the best
  assert.equal(stagnating([1, 8], [8, 10], [15, 9], [22, 9], [29, 9]), false); // older trainings do not count
  assert.equal(stagnating([1, 10], [8, 9], [15, 10], [22, 9], [29, 10]), true); // a tie is no new best
  assert.equal(stagnating([1, 10], [8, 9], [15, 11], [22, 9], [29, 9]), false);
});

test('progress, overview, order and seconds', () => {
  const sessions = [session(1, [[50, 10]]), session(15, [[60, 10]]), session(16, [[0, 30], [0, 45]], { id: 'plank', loadType: 'bodyweight', metric: 'seconds' })];
  const stats = S.exerciseStats(sessions);
  assert.deepEqual(stats.map((e) => e.id), ['plank', 'x']);
  assert.deepEqual(stats[0].points[0].values, { seconds: 45, total: 75 });
  assert.deepEqual(S.progressSinceStart(stats[1]), { days: 14, weight: 10, percent: 20 });
  assert.equal(S.progressSinceStart(stats[0]), null);
  assert.deepEqual(S.overview(sessions, stats, Date.UTC(2030, 1, 5)), { sessions: 3, recent: 2, records: 0 });
  assert.deepEqual(S.overview([], [], 0), { sessions: 0, recent: 0, records: 0 });
});

test('parseBodyweight: empty is allowed, typos are not', () => {
  assert.equal(parseBodyweight(' '), null);
  assert.equal(parseBodyweight('80,5'), 80.5);
  for (const bad of ['8', '805', 'x', '-80']) assert.equal(parseBodyweight(bad), undefined);
});

test('parseDuration: whole minutes up to a day', () => {
  assert.equal(parseDuration('62'), 62);
  assert.equal(parseDuration(' 1 '), 1);
  assert.equal(parseDuration('1440'), 1440);
  for (const bad of ['', ' ', '0', '1441', '-5', '62,5', '62.0', '1e2', '0x10', 'x']) {
    assert.equal(parseDuration(bad), undefined, bad);
  }
});

test('session summary: records, change and order, unaffected by later trainings', () => {
  const day = (n, ...list) => {
    const made = list.map(([id, sets, options]) => session(n, sets, { id, ...options }));
    return { ...made[0], routineId: 'a', routineName: 'A', blocks: made.flatMap((s) => s.blocks) };
  };
  const first = day(1, ['x', [[50, 10]]], ['y', [[20, 10]]]);
  const second = day(8, ['y', [[20, 10]]], ['x', [[55, 10]]], ['z', [[10, 10]]]);
  const later = day(15, ['x', [[100, 10]]]);
  const result = S.sessionSummary([later, second, first], 's8');
  assert.deepEqual(result, S.sessionSummary([first, second], 's8'));
  assert.deepEqual(result.exercises.map((e) => [e.id, e.first, e.percent, e.records]), [
    ['y', false, 0, []], ['x', false, 10, ['e1rm', 'weight', 'volume']], ['z', true, null, []],
  ]);
  assert.equal(result.exercises[1].best.weight, 55);
  assert.equal(result.exercises[1].values.weight, 55);
  assert.equal(result.volume, 200 + 550 + 100);
  assert.equal(result.percent, 21); // 700 -> 850
});

test('session summary compares volume with the same routine only', () => {
  const of = (n, weight, routineId, routineName) => ({ ...session(n, [[weight, 10]]), routineId, routineName });
  const list = [of(1, 50, 'a', 'A'), of(2, 80, 'b', 'A'), of(3, 90, 'a', 'B'), of(4, 60, 'a', 'A')];
  assert.equal(S.sessionSummary(list, 's4').percent, 20);
  assert.equal(S.sessionSummary(list, 's3').percent, null);
  assert.equal(S.sessionSummary([of(1, 0, 'a', 'A'), of(2, 50, 'a', 'A')], 's2').percent, null);
});

test('session summary: unknown values and empty trainings', () => {
  const assisted = { loadType: 'assisted' };
  const unknown = [session(1, [[20, 8]], assisted), session(2, [[15, 8]], assisted)];
  const result = S.sessionSummary(unknown, 's2');
  assert.equal(result.volume, null);
  assert.equal(result.exercises[0].percent, null); // repetitions are the main metric
  const hold = session(3, [[0, 30]], { id: 'plank', metric: 'seconds' });
  const mixed = { ...hold, blocks: [...hold.blocks, ...session(3, [[50, 10]]).blocks] };
  assert.equal(S.sessionSummary([mixed], 's3').volume, 500);
  assert.equal(S.sessionSummary([session(1, [[0, 10]]), session(2, [[50, 10]])], 's2').exercises[0].percent, null);
  assert.equal(S.sessionSummary([session(1, [[50, 5]], { done: false })], 's1'), null);
  assert.equal(S.sessionSummary(unknown, 'missing'), null);
});

const running = (day, sets, o) => {
  const made = session(day, sets, o);
  made.id = 'running';
  return made;
};
const found = (history, current) => S.recordFinder(history)(current, 'x');

test('recordFinder: only the strongest set of those beating the old best', () => {
  const history = [session(1, [[50, 10]])];
  const current = running(8, [[50, 11], [56, 10], [56, 10], [40, 30]]);
  const [a, , , d] = current.blocks[0].slots[0].entry.sets;
  assert.equal(found(history, current).set, d); // estimated maximum 80 kg
  d.done = false;
  const next = found(history, current);
  assert.equal(next.set, current.blocks[0].slots[0].entry.sets[1]); // the first of two equal ones
  assert.deepEqual(next.records.map((r) => r.metric), ['e1rm', 'weight']);
  near(next.records[0].value, 56 * (1 + 10 / 30));
  for (const set of current.blocks[0].slots[0].entry.sets.slice(1)) set.done = false;
  assert.equal(found(history, current).set, a);
  a.value = 10;
  assert.equal(found(history, current), null); // equalled, not beaten
});

test('recordFinder: no first time, warm-ups or unticked sets; less assistance and longer are better', () => {
  assert.equal(found([], running(1, [[50, 10]])), null);
  const history = [session(1, [[50, 10]])];
  assert.equal(found(history, running(8, [[90, 10]], { type: 'warmup' })), null);
  assert.equal(found(history, running(8, [[90, 10]], { done: false })), null);
  const assisted = { loadType: 'assisted', bodyweight: 80 };
  const help = found([session(1, [[30, 8]], assisted)], running(8, [[25, 8]], assisted));
  assert.deepEqual(help.records.map((r) => r.metric), ['e1rm', 'weight']);
  assert.equal(help.records[1].value, -25);
  const hold = { metric: 'seconds', loadType: 'bodyweight' };
  assert.deepEqual(found([session(1, [[0, 40]], hold)], running(8, [[0, 45]], hold)).records, [{ metric: 'seconds', value: 45 }]);
  // More time in total is no record of a set.
  assert.equal(found([session(1, [[0, 40]], hold)], running(8, [[0, 40], [0, 40]], hold)), null);
});

test('recordFinder agrees with the summary of the finished workout', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const pick = (list) => list[random(list.length)];
  let stars = 0;
  for (let run = 0; run < 400; run += 1) {
    const ids = ['a', 'b', 'c'];
    const kind = Object.fromEntries(ids.map((id) => [id, {
      loadType: pick(['external', 'bodyweight', 'assisted']), metric: pick(['reps', 'reps', 'seconds']),
      name: pick(['Presse', 'Hyperextension', 'Liegestütz']),
    }]));
    const weightless = random(3) === 0;
    const workout = (day) => ({
      id: `s${day}`, startedAt: new Date(Date.UTC(2030, 0, day)).toISOString(), routineId: 'r', routineName: 'R',
      bodyweight: weightless || random(3) === 0 ? null : 60 + random(5) * 5,
      blocks: ids.filter(() => random(4) > 0).map((id) => ({ slots: [{ entry: {
        exerciseId: id, exerciseName: random(9) === 0 ? 'Crunch' : kind[id].name, loadType: kind[id].loadType,
        metric: random(12) === 0 ? 'seconds' : kind[id].metric,
        sets: Array.from({ length: 1 + random(3) }, () => ({
          type: random(5) === 0 ? 'warmup' : 'work', weight: random(6) * 5, value: random(5) * 3, rir: null, done: random(5) > 0,
        })),
      } }] })),
    });
    const history = Array.from({ length: random(5) }, (_, i) => workout(i + 1));
    const current = workout(20);
    const find = S.recordFinder(history);
    const done = structuredClone(current);
    for (const { slots } of done.blocks) for (const { entry } of slots) entry.sets = entry.sets.filter((s) => s.done);
    done.blocks = done.blocks.filter((b) => b.slots[0].entry.sets.length);
    const summary = S.sessionSummary([...history, done], done.id);
    const expected = (summary?.exercises ?? [])
      .filter((e) => e.records.some((m) => m !== 'volume' && m !== 'total')).map((e) => e.id).sort();
    const starred = ids.filter((id) => find(current, id));
    stars += starred.length;
    assert.deepEqual(starred, expected, `run ${run}`);
  }
  assert.ok(stars > 50, String(stars));
});

test('session summary: a shortened training says nothing about the volume of the whole', () => {
  const of = (n, weight, minutes) => ({ ...session(n, [[weight, 10]]), routineId: 'a', routineName: 'A', ...(minutes && { minutes }) });
  const list = [of(1, 50), of(2, 30, 30), of(3, 60)];
  assert.equal(S.sessionSummary(list, 's2').percent, null);
  assert.equal(S.sessionSummary(list, 's3').percent, 20, 'compared with the last full one');
  assert.equal(S.sessionSummary([of(1, 50, 30), of(2, 60)], 's2').percent, null);
  // Each exercise is still compared with its last time.
  assert.equal(S.sessionSummary(list, 's2').exercises[0].percent, -40);
});
