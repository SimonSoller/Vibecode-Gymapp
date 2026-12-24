// Pure training logic: no DOM, storage, clock or randomness.

const round3 = (n) => Math.round(n * 1000) / 1000;
const time = (iso) => Date.parse(iso) || 0;

/** Next weight step; direction +1 = harder, -1 = easier. Returns `weight` if there is no further step. */
export function nextWeight(exercise, weight, direction) {
  // For assisted exercises the weight is assistance, so harder means less.
  const up = (exercise.loadType === 'assisted' ? -direction : direction) > 0;
  const list = exercise.weights;
  if (list?.length) {
    const found = up ? list.find((w) => w > weight) : list.findLast((w) => w < weight);
    return found ?? weight;
  }
  const step = exercise.weightStep;
  if (!step) return weight;
  return Math.max(0, round3(weight + (up ? step : -step)));
}

const sortedByStart = (sessions) =>
  [...sessions].sort((a, b) => time(b.startedAt) - time(a.startedAt) || String(b.id).localeCompare(String(a.id)));

const entriesOf = (session) => session.blocks.flatMap((b) => b.slots.map((s) => s.entry));

/** Done work sets of one exercise, newest session first. */
export function getHistory(sessions, exerciseId) {
  const history = [];
  for (const session of sortedByStart(sessions)) {
    // If an exercise occurs twice in a session, the later occurrence counts as newer.
    for (const entry of entriesOf(session).reverse()) {
      if (entry.exerciseId !== exerciseId) continue;
      const sets = entry.sets
        .filter((s) => s.type === 'work' && s.done)
        .map(({ weight, value, rir }) => ({ weight, value, rir }));
      if (sets.length) {
        history.push({ sessionId: session.id, startedAt: session.startedAt, plannedSets: entry.plannedSets, sets });
      }
    }
  }
  return history;
}

const plannedCount = (exercise, setCount) => Math.min(setCount ?? exercise.sets.length, exercise.sets.length);

/** Verdict for one previous set, judged against the rep (or second) range. */
function judge(exercise, p) {
  const [lo, hi] = exercise.range;
  const [big, small] = exercise.metric === 'seconds' ? [10, 5] : [2, 1];
  if (p.value >= hi) return { kind: 'top' };
  if (p.value < lo) return { kind: 'below' };
  return p.rir === 2
    ? { kind: 'in', value: Math.min(p.value + big, hi), action: 'more-reps' }
    : { kind: 'in', value: Math.min(p.value + small, hi), action: 'plus-one' };
}

/** Moves one step; if no step exists, returns the fallback value and action instead. */
function step(exercise, weight, direction, moved, stuck) {
  const next = nextWeight(exercise, weight, direction);
  return next === weight ? { weight, ...stuck } : { weight: next, ...moved };
}

const increase = (exercise, weight) => step(exercise, weight, 1,
  { value: exercise.range[0], action: 'increase' }, { value: exercise.range[1], action: 'hold' });

const decrease = (exercise, weight) => step(exercise, weight, -1,
  { value: exercise.range[0], action: 'decrease' }, { value: exercise.range[0], action: 'repeat' });

function dynamicSet(exercise, history, i) {
  const having = history.filter((h) => h.sets[i]);
  const p = having.length ? having[0].sets[i] : history[0].sets.at(-1);
  const verdict = judge(exercise, p);
  if (verdict.kind === 'top') return increase(exercise, p.weight);
  if (verdict.kind === 'below') {
    const older = having[1]?.sets[i];
    if (older && older.value < exercise.range[0] && older.weight === p.weight) return decrease(exercise, p.weight);
    return { weight: p.weight, value: exercise.range[0], action: 'repeat' };
  }
  return { weight: p.weight, value: verdict.value, action: verdict.action };
}

function classicSets(exercise, history, count) {
  const [lo, hi] = exercise.range;
  const [newest, older] = history;
  const easiest = exercise.loadType === 'assisted' ? Math.max : Math.min;
  const base = (entry) => easiest(...entry.sets.map((s) => s.weight));
  const weight = base(newest);
  const all = (suggestion) => Array.from({ length: count }, () => ({ ...suggestion }));

  if (newest.sets.length >= newest.plannedSets && newest.sets.every((s) => s.value >= hi)) {
    return all(increase(exercise, weight));
  }
  const failed = (entry) => entry.sets.some((s) => s.value < lo);
  if (older && failed(newest) && failed(older) && base(older) === weight) {
    return all(decrease(exercise, weight));
  }
  return Array.from({ length: count }, (_, i) => {
    const verdict = judge(exercise, newest.sets[i] ?? newest.sets.at(-1));
    if (verdict.kind === 'top') return { weight, value: hi, action: 'hold' };
    if (verdict.kind === 'below') return { weight, value: lo, action: 'repeat' };
    return { weight, value: verdict.value, action: verdict.action };
  });
}

/** One suggestion {weight, value, action, previous} per planned work set. `history` comes from getHistory. */
export function suggestSets(exercise, history, setCount) {
  const count = plannedCount(exercise, setCount);
  if (!history.length) {
    return Array.from({ length: count }, () =>
      ({ weight: exercise.startWeight, value: exercise.range[0], action: 'start', previous: null }));
  }
  const suggestions = exercise.progression === 'dynamic'
    ? Array.from({ length: count }, (_, i) => dynamicSet(exercise, history, i))
    : classicSets(exercise, history, count);
  return suggestions.map((s, i) => ({ ...s, previous: history[0].sets[i] ? { ...history[0].sets[i] } : null }));
}

/** Fixed target RIR of set i: 0 in the last work set, 0–1 before it, none for warmups. */
export function targetRir(entry, i) {
  if (entry.sets[i].type !== 'work') return null;
  return entry.sets.findLastIndex((s) => s.type === 'work') === i ? '0' : '0–1';
}

export function createEntry(exercise, setCount, sessions) {
  const count = plannedCount(exercise, setCount);
  const warmup = exercise.warmup.map((w) => ({
    type: 'warmup', weight: w.weight, value: w.reps, rir: null, done: false,
    action: null, suggestion: null, previous: null,
  }));
  const history = getHistory(sessions, exercise.id);
  const work = suggestSets(exercise, history, setCount).map((s, i) => {
    const suggestion = { weight: s.weight, value: s.value };
    // Sets start with what was done last time; the suggestion is only offered.
    const { weight, value } = history.find((e) => e.sets[i])?.sets[i] ?? history[0]?.sets.at(-1) ?? suggestion;
    return {
      type: 'work', weight, value, rir: null, done: false,
      action: s.action, suggestion, previous: s.previous,
    };
  });
  const last = sortedByStart(sessions).flatMap(entriesOf).find((e) => e.exerciseId === exercise.id);
  return {
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    loadType: exercise.loadType,
    metric: exercise.metric,
    range: [...exercise.range],
    restSeconds: exercise.restSeconds,
    plannedSets: count,
    note: last?.note || exercise.note,
    sets: [...warmup, ...work],
  };
}

const findExercise = (plan, id) => plan.exercises.find((e) => e.id === id);

export function createSession(plan, routineId, sessions, { id, now, bodyweight }) {
  const routine = plan.routines.find((r) => r.id === routineId);
  if (!routine) throw new Error(`Unknown routine: ${routineId}`);
  return {
    schemaVersion: 1,
    id,
    startedAt: now,
    endedAt: null,
    planName: plan.name,
    routineId: routine.id,
    routineName: routine.name,
    bodyweight: bodyweight ?? null,
    blocks: routine.blocks.map((block) => ({
      slots: block.slots.map((slot) => ({
        options: [slot.exerciseId, ...slot.alternatives],
        setCount: slot.setCount,
        entry: createEntry(findExercise(plan, slot.exerciseId), slot.setCount, sessions),
      })),
    })),
  };
}

/** Names of the routine's primary exercises for which a weight increase is due. */
export function readyToIncrease(plan, routineId, sessions) {
  const routine = plan.routines.find((r) => r.id === routineId);
  const names = new Set();
  for (const slot of routine?.blocks.flatMap((b) => b.slots) ?? []) {
    const exercise = findExercise(plan, slot.exerciseId);
    const suggestions = suggestSets(exercise, getHistory(sessions, exercise.id), slot.setCount);
    if (suggestions.some((s) => s.action === 'increase')) names.add(exercise.name);
  }
  return [...names];
}

/**
 * Rough duration of a routine in minutes, rounded to 5. Assumes 3 min of general warmup, 1 min per
 * warmup set and 45 s per work set. The rest after an exercise's last set covers changing stations.
 */
export function estimateMinutes(plan, routineId) {
  const routine = plan.routines.find((r) => r.id === routineId);
  let seconds = 180;
  for (const slot of routine.blocks.flatMap((b) => b.slots)) {
    const exercise = findExercise(plan, slot.exerciseId);
    const setSeconds = exercise.metric === 'seconds' ? exercise.range[1] : 45;
    seconds += exercise.warmup.length * 60 + plannedCount(exercise, slot.setCount) * (setSeconds + exercise.restSeconds);
  }
  return Math.max(5, Math.round(seconds / 300) * 5);
}

/** Copy of the session with endedAt set and everything not done removed. */
export function finishSession(session, nowISO) {
  const copy = structuredClone(session);
  copy.endedAt = nowISO;
  copy.blocks = copy.blocks
    .map((block) => ({
      ...block,
      slots: block.slots.filter((slot) => {
        slot.entry.sets = slot.entry.sets.filter((s) => s.done);
        return slot.entry.sets.length > 0;
      }),
    }))
    .filter((block) => block.slots.length > 0);
  return copy;
}

export function lastBodyweight(sessions) {
  return sortedByStart(sessions).find((s) => s.bodyweight != null)?.bodyweight ?? null;
}

export function countDoneSets(session) {
  const work = entriesOf(session).flatMap((e) => e.sets).filter((s) => s.type === 'work');
  return { done: work.filter((s) => s.done).length, total: work.length };
}

export function remainingSeconds(endAtMs, nowMs) {
  return Math.max(0, Math.ceil((endAtMs - nowMs) / 1000));
}

export function parseNumber(str) {
  if (typeof str !== 'string') return null;
  const text = str.trim();
  if (!/^(\d+([.,]\d+)?|[.,]\d+)$/.test(text)) return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Bodyweight field: null when left empty, undefined when it cannot be right. */
export function parseBodyweight(text) {
  if (text.trim() === '') return null;
  const n = parseNumber(text);
  return n !== null && n >= 30 && n <= 300 ? n : undefined;
}

export function formatNumber(n) {
  return n.toLocaleString('de-DE', { maximumFractionDigits: 2, useGrouping: false });
}

export function formatWeight(loadType, weight) {
  if (!weight) return '-';
  if (loadType === 'external') return `${formatNumber(weight)} kg`;
  return loadType === 'assisted' ? `\u2212${formatNumber(weight)} kg` : `KG + ${formatNumber(weight)} kg`;
}

export function formatSet({ loadType, metric }, set) {
  const value = `${formatNumber(set.value)}${metric === 'seconds' ? ' s' : ''}`;
  const rir = set.rir == null ? '' : ` @ ${set.rir === 2 ? '2+' : set.rir} RIR`;
  return `${formatWeight(loadType, set.weight)} × ${value}${rir}`;
}

export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  return h ? `${h}:${two(m)}:${two(total % 60)}` : `${m}:${two(total % 60)}`;
}
