// What several modules need to read a list of sessions. Pure.

export const DAY = 86400000;

/**
 * Walking and the like: counted in minutes, its „weight“ is the speed level. No progression, no effort (RIR),
 * no rest, no warm-ups, no muscles.
 * @param {{ metric: string }} x an exercise, entry or point
 */
export const isCardio = (x) => x.metric === 'minutes';

/** The entries of a session in the order trained. */
export const entriesOf = (session) => session.blocks.flatMap((b) => b.slots).map((slot) => slot.entry);

/** The exercises of a session, each once, in the order trained. */
export const exerciseIds = (session) => [...new Set(entriesOf(session).map((e) => e.exerciseId))];

/** Whether any work set was done: only then there is something to evaluate. */
export const hasDoneWork = (session) => entriesOf(session).some((e) => e.sets.some((s) => s.type === 'work' && s.done));

/**
 * Caches `compute(sessions, key)` per sessions array. This relies on a rule of app.js: every change to a
 * training replaces the array (see saveSession), and the arrays are never mutated in place. The result is
 * shared between callers, which must not change it.
 */
export function perSessions(compute) {
  const cache = new WeakMap();
  return (sessions, key) => {
    if (!cache.has(sessions)) cache.set(sessions, new Map());
    const known = cache.get(sessions);
    if (!known.has(key)) known.set(key, compute(sessions, key));
    return known.get(key);
  };
}

const time = (iso) => Date.parse(iso) || 0;

// Newest first. Cached, as most callers need it once per exercise.
export const sortedByStart = perSessions((sessions) =>
  [...sessions].sort((a, b) => time(b.startedAt) - time(a.startedAt) || String(b.id).localeCompare(String(a.id))));

/** @returns {number | null} the latest one entered */
export const lastBodyweight = (sessions) => sortedByStart(sessions).find((s) => s.bodyweight != null)?.bodyweight ?? null;

// By start time, as imported files may write it with different time zone offsets.
export const newestFirst = (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt);
export const oldestFirst = perSessions((sessions) => [...sessions].sort((a, b) => newestFirst(b, a)));

/** Removes the marks of values set by hand: they only matter while the workout runs. */
export function dropOwnMarks(session) {
  for (const set of entriesOf(session).flatMap((e) => e.sets)) delete set.own;
  return session;
}
