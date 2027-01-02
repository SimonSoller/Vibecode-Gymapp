// Evaluation of finished sessions: loads, records and trends. Pure, like logic.js.
import { DAY, isCardio, oldestFirst, perSessions } from './sessions.js';

/** @typedef {import('./types.js').LoadType} LoadType */
/** @typedef {import('./types.js').Muscles} Muscles */
/** @typedef {import('./types.js').Session} Session */
/** @typedef {import('./types.js').Stats} Stats */
/** @typedef {import('./types.js').Point} Point */

const EPS = 1e-6;
const TREND_SPAN = 4; // trainings to look back
const STALE_DAYS = 28; // without a new best until an exercise stagnates

const max = (list) => list.reduce((m, v) => (v !== null && (m === null || v > m) ? v : m), null);
const sum = (list) => list.reduce((total, v) => total + v, 0);

/**
 * Bodyweight per session id as {value, own}. Every session uses the weight entered that day; without
 * an entry (own: false) the last known one before it counts, or else the first one after it.
 * @param {Session[]} sessions
 */
export function bodyweights(sessions) {
  const sorted = oldestFirst(sessions);
  let known = sorted.find((s) => s.bodyweight !== null)?.bodyweight ?? null;
  return new Map(sorted.map((s) => {
    if (s.bodyweight !== null) known = s.bodyweight;
    return [s.id, { value: known, own: s.bodyweight !== null }];
  }));
}

// Share of the bodyweight an exercise moves, from rounded body segment masses: the legs are about
// 40 %, shanks and feet about 10 %. In a push-up the hands carry about 65 %, on the knees about 50 %.
// The glute ham raise is done on the hyperextension bench, bending at the hip: only the upper body moves.
// The first match wins, so knee push-ups come before push-ups.
/** @type {[RegExp, number][]} */
const SHARES = [
  [/knie-?liegestütz|liegestütz.*knie|knee[ -]?push[ -]?up|push[ -]?up.*knee/, 0.5],
  [/liegestütz|push[ -]?up/, 0.65],
  [/hyper[ -]?extension|back extension|rückenstrecker|\bsit[ -]?up|crunch|glute[ -]ham[ -]raise/, 0.6],
  [/nordic.*curl/, 0.9],
];

/** @param {string} name @returns {number} */
export function bodyweightShare(name) {
  const lower = name.normalize().toLowerCase();
  return SHARES.find(([pattern]) => pattern.test(lower))?.[1] ?? 1;
}

/**
 * Weight actually moved, or null if it depends on an unknown bodyweight.
 * @param {LoadType} loadType
 * @param {number} weight
 * @param {number | null} bodyweight
 * @param {number} [share]
 * @returns {number | null}
 */
export function effectiveLoad(loadType, weight, bodyweight, share = 1) {
  if (loadType === 'external') return weight;
  if (bodyweight === null) return null;
  const body = bodyweight * share;
  return loadType === 'assisted' ? Math.max(0, body - weight) : body + weight;
}

/** Epley formula; a single repetition is the maximum itself. */
export const estimate1RM = (load, reps) => (reps <= 1 ? load : load * (1 + reps / 30));

// The work sets that are evaluated.
const counting = (entries) => entries.flatMap((e) => e.sets).filter((s) => s.type === 'work' && s.done && s.value > 0);

function entriesById(session) {
  const entries = new Map();
  for (const { entry } of session.blocks.flatMap((b) => b.slots)) {
    entries.set(entry.exerciseId, [...(entries.get(entry.exerciseId) ?? []), entry]);
  }
  return entries;
}

const beats = (value, best) => value > best + EPS;

// In all values larger is better, so assistance counts as negative weight.
const signedWeight = (loadType, weight) => (loadType === 'assisted' ? 0 - weight : weight);

function toPoint(session, entries, bodyweight, share) {
  const { loadType, metric, exerciseName } = entries[0];
  const sets = counting(entries).map((s) => {
    const load = effectiveLoad(loadType, s.weight, bodyweight.value, share);
    return { ...s, load, e1rm: load === null ? null : estimate1RM(load, s.value), signed: signedWeight(loadType, s.weight) };
  });
  if (!sets.length) return null;
  const reps = metric === 'reps';
  const cardio = isCardio({ metric });
  const rank = (s) => (reps ? [s.e1rm ?? s.signed, s.value] : [s.value, s.signed]);
  const best = sets.reduce((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return y[0] > x[0] + EPS || (Math.abs(y[0] - x[0]) <= EPS && y[1] > x[1]) ? b : a;
  });
  return {
    sessionId: session.id,
    startedAt: session.startedAt,
    exerciseName,
    loadType,
    metric,
    bodyweight: loadType === 'external' ? null : bodyweight,
    sets,
    best,
    // A walk: its minutes and the speed level, null if none was given. Neither is a strength.
    values: cardio ? {
      minutes: sum(sets.map((s) => s.value)),
      level: max(sets.map((s) => s.weight)) || null,
    } : reps ? {
      e1rm: max(sets.map((s) => s.e1rm)),
      weight: max(sets.map((s) => s.signed)),
      volume: sets.some((s) => s.load === null) ? null : sum(sets.map((s) => s.load * s.value)),
      reps: max(sets.map((s) => s.value)),
    } : {
      seconds: max(sets.map((s) => s.value)),
      total: sum(sets.map((s) => s.value)),
    },
  };
}

// The first metric is the one trends are based on.
/** @returns {import('./types.js').StatMetric[]} */
function metricsOf(points) {
  if (points[0].metric === 'seconds') return ['seconds', 'total'];
  if (isCardio(points[0])) return ['minutes', 'level'];
  return points[0].values.e1rm === null ? ['reps', 'weight'] : ['e1rm', 'weight', 'volume'];
}

// Repetitions alone say nothing while the weight changes, so there is no trend without bodyweight.
function trendOf(points, metric) {
  if (points.length < 2 || metric === 'reps' || metric === 'minutes') return null;
  const from = points[Math.max(0, points.length - 1 - TREND_SPAN)].values[metric];
  if (!from) return null;
  const percent = Math.round((points.at(-1).values[metric] / from - 1) * 100);
  return { percent, direction: Math.sign(percent) };
}

function stagnates(points, metric) {
  if (metric === 'reps' || metric === 'minutes') return false;
  const top = max(points.map((p) => p.values[metric]));
  const since = points.findIndex((p) => p.values[metric] >= top - EPS);
  return points.length - 1 - since >= TREND_SPAN
    && Date.parse(points.at(-1).startedAt) - Date.parse(points[since].startedAt) >= STALE_DAYS * DAY;
}

/** Statistics of every exercise ever done, the most recent first. Points run from old to new. */
export const exerciseStats = perSessions(computeStats);

/** @param {Session[]} sessions @returns {Stats[]} */
function computeStats(sessions) {
  const weights = bodyweights(sessions);
  const sorted = oldestFirst(sessions);
  // The latest name counts for all trainings, else a rename would look like progress.
  const shares = new Map(sorted.flatMap((s) => s.blocks).flatMap((b) => b.slots)
    .map(({ entry }) => [entry.exerciseId, bodyweightShare(entry.exerciseName)]));
  const byId = new Map();
  for (const session of sorted) {
    for (const [id, list] of entriesById(session)) {
      const point = toPoint(session, list, weights.get(session.id), shares.get(id));
      if (!point) continue;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(point);
    }
  }
  const result = [...byId].map(([id, all]) => {
    // A plan change from repetitions to seconds makes older values incomparable.
    const points = all.filter((p) => p.metric === all.at(-1).metric);
    const metrics = metricsOf(points);
    const last = points.at(-1);
    const best = Object.fromEntries(metrics.map((m) => [m, null]));
    for (const point of points) {
      point.records = [];
      // A walk has no records.
      for (const m of isCardio(point) ? [] : metrics) {
        if (best[m] && !beats(point.values[m], best[m].value)) continue;
        if (best[m]) point.records.push(m);
        best[m] = { value: point.values[m], startedAt: point.startedAt };
      }
    }
    return {
      id,
      name: last.exerciseName,
      loadType: last.loadType,
      metric: last.metric,
      bodyweightShare: shares.get(id),
      metrics,
      points,
      records: best,
      trend: trendOf(points, metrics[0]),
      stagnating: stagnates(points, metrics[0]),
    };
  });
  return result.reverse().sort((a, b) => Date.parse(b.points.at(-1).startedAt) - Date.parse(a.points.at(-1).startedAt));
}

// The value of one set per metric. Volume and total time grow with every set, so no single set holds them.
const SET_VALUE = { e1rm: (s) => s.e1rm, weight: (s) => s.signed, reps: (s) => s.value, seconds: (s) => s.value };

/**
 * For a running workout: returns (session, exerciseId) => the set that holds a new best as
 * {set, records: [{metric, value}]}, or null. It judges like exerciseStats, so it agrees with the summary.
 * The earlier bests are computed once per exercise; `sessions` must not change meanwhile.
 * @param {Session[]} sessions
 */
export function recordFinder(sessions) {
  const sorted = oldestFirst(sessions);
  const known = sorted.findLast((s) => s.bodyweight !== null)?.bodyweight ?? null;
  const cache = new Map();

  function earlier(session, id, metric, share) {
    const key = JSON.stringify([id, metric, share, session.bodyweight]);
    if (!cache.has(key)) {
      const weights = bodyweights([...sorted, session]);
      const points = sorted.map((s) => {
        const list = entriesById(s).get(id);
        return list && toPoint(s, list, weights.get(s.id), share);
      }).filter((p) => p?.metric === metric);
      cache.set(key, points.length ? metricsOf(points).filter((m) => SET_VALUE[m])
        .map((m) => [m, max(points.map((p) => p.values[m]))]) : []);
    }
    return cache.get(key);
  }

  return (session, id) => {
    const entries = entriesById(session).get(id);
    if (!entries) return null;
    const share = bodyweightShare(entries.at(-1).exerciseName);
    const point = toPoint(session, entries, { value: session.bodyweight ?? known }, share);
    if (!point) return null;
    const bests = earlier(session, id, point.metric, share);
    const lead = bests.find(([m, best]) => point.sets.some((s) => beats(SET_VALUE[m](s), best)));
    if (!lead) return null;
    // Only the strongest set is marked, the first one of equals.
    const value = SET_VALUE[lead[0]];
    const index = point.sets.reduce((a, s, i) => (beats(value(s), value(point.sets[a])) ? i : a), 0);
    const held = point.sets[index];
    return {
      set: counting(entries)[index],
      records: bests.filter(([m, best]) => beats(SET_VALUE[m](held), best))
        .map(([metric]) => ({ metric, value: SET_VALUE[metric](held) })),
    };
  };
}

/** One training compared with those before it, or null if it has no evaluated exercise. */
export const sessionSummary = perSessions(summarize);

/** @param {Session[]} sessions @param {string} sessionId */
function summarize(sessions, sessionId) {
  const sorted = oldestFirst(sessions);
  const index = sorted.findIndex((s) => s.id === sessionId);
  if (index < 0) return null;
  const session = sorted[index];
  // Later trainings must not change records, bodyweight or the metric.
  const earlier = sorted.slice(0, index);
  const stats = exerciseStats([...earlier, session]);
  const byId = new Map(stats.map((e) => [e.id, e]));
  const ids = new Set(session.blocks.flatMap((b) => b.slots).map((slot) => slot.entry.exerciseId));
  const exercises = [...ids].flatMap((id) => {
    const exercise = byId.get(id);
    const point = exercise?.points.at(-1);
    if (point?.sessionId !== sessionId) return [];
    const { name, loadType, metric, metrics, points } = exercise;
    const main = metrics[0];
    const before = points.at(-2)?.values[main];
    return [{
      id, name, loadType, metric, best: point.best, records: point.records, values: point.values,
      first: points.length === 1,
      percent: before && main !== 'reps' && !isCardio({ metric })
        ? Math.round((point.values[main] / before - 1) * 100) : null,
    }];
  });
  if (!exercises.length) return null;
  // Null if no exercise of that training has a known volume.
  const volumeOf = (id) => {
    const known = stats.flatMap((e) => e.points).filter((p) => p.sessionId === id)
      .map((p) => p.values.volume).filter((v) => v !== undefined && v !== null);
    return known.length ? sum(known) : null;
  };
  const volume = volumeOf(sessionId);
  // A shortened training has less volume on purpose: the whole is only compared between full ones.
  const last = session.minutes ? undefined : earlier.findLast((s) => !s.minutes
    && s.routineId === session.routineId && s.routineName === session.routineName);
  const lastVolume = last ? volumeOf(last.id) : null;
  return {
    exercises,
    volume,
    percent: volume !== null && lastVolume ? Math.round((volume / lastVolume - 1) * 100) : null,
  };
}

/**
 * Change from the first to the latest training, or null if there is only one.
 * @param {Stats} stats
 */
export function progressSinceStart({ points, metrics }) {
  if (points.length < 2) return null;
  const [first, last] = [points[0], points.at(-1)];
  const from = first.values[metrics[0]];
  return {
    days: Math.round((Date.parse(last.startedAt) - Date.parse(first.startedAt)) / DAY),
    weight: metrics.includes('weight') ? last.values.weight - first.values.weight : null,
    percent: from && metrics[0] !== 'reps' && metrics[0] !== 'minutes'
      ? Math.round((last.values[metrics[0]] / from - 1) * 100) : null,
  };
}

/** @param {Session[]} sessions @param {Stats[]} stats @param {number} nowMs */
export function overview(sessions, stats, nowMs) {
  const last = oldestFirst(sessions).at(-1);
  return {
    sessions: sessions.length,
    recent: sessions.filter((s) => nowMs - Date.parse(s.startedAt) < 28 * DAY).length,
    records: stats.filter((e) => e.points.at(-1).sessionId === last?.id && e.points.at(-1).records.length).length,
  };
}
