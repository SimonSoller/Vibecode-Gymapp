// Pure validation and export formats for plans, backups and CSV.
import { MUSCLES } from './muscles.js';
import { dropOwnMarks, entriesOf, isCardio, oldestFirst, sortedByStart } from './sessions.js';

/** @typedef {import('./types.js').Active} Active */
/** @typedef {import('./types.js').Muscles} Muscles */
/** @typedef {import('./types.js').Plan} Plan */
/** @typedef {import('./types.js').Session} Session */

export const LOAD_TYPES = ['external', 'bodyweight', 'assisted'];
export const METRICS = ['reps', 'seconds', 'minutes'];
/** What a plan may hold at most. */
export const LIMITS = Object.freeze({
  name: 100, id: 64, note: 1000, exercises: 200, routines: 50, blocks: 50, slots: 10, alternatives: 10,
  sets: 20, warmup: 5, rest: 3600, range: 3600, minutes: 300, weight: 2000, weightStep: 500,
});
const PROGRESSIONS = ['classic', 'dynamic'];
const ACTIONS = ['start', 'increase', 'more-reps', 'plus-one', 'repeat', 'decrease', 'hold',
  'reps-first', 'after-break', 'after-long-break', 'adapted'];
export const RESERVED_IDS = ['__proto__', 'constructor', 'prototype'];
const MAX_ERRORS = 20;
const BACKUP_TYPE = 'workout-tracker-backup';
// Only sessions; restoring it as a backup would erase the plan, so it has a type of its own.
const HISTORY_TYPE = 'workout-tracker-history';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v, min = 0, max = Number.MAX_VALUE) => Number.isFinite(v) && v >= min && v <= max;
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isText = (v, max, min = 0) => typeof v === 'string' && v.length <= max && v.trim().length >= min;
const isDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** Collects error messages; check() reports a failed condition and returns whether it held. */
function collector() {
  const errors = [];
  const check = (ok, where, message) => {
    if (!ok && errors.length < MAX_ERRORS) errors.push(`${where}: ${message}`);
    return Boolean(ok);
  };
  return { errors, check };
}

// ---------- Plan ----------

export function validatePlan(raw) {
  try {
    return readPlan(raw);
  } catch {
    return { ok: false, errors: ['Plan: Datei konnte nicht gelesen werden.'] };
  }
}

function readPlan(raw) {
  const { errors, check } = collector();
  if (!check(isObject(raw), 'Plan', 'muss ein JSON-Objekt sein.')) return { ok: false, errors };

  const list = (v, where, min, max) =>
    check(Array.isArray(v) && v.length >= min && v.length <= max, where, `muss eine Liste mit ${min} bis ${max} Einträgen sein.`)
      ? Array.from(v)
      : [];
  const object = (v, where) => (check(isObject(v), where, 'muss ein Objekt sein.') ? v : null);
  const name = (v, where) => check(isText(v, LIMITS.name, 1), where, `muss ein Text mit 1 bis ${LIMITS.name} Zeichen sein.`);
  const id = (v, where, seen) => {
    if (!check(isText(v, LIMITS.id, 1) && !RESERVED_IDS.includes(v), where, `muss eine gültige ID mit 1 bis ${LIMITS.id} Zeichen sein.`)) return;
    check(!seen.has(v), where, `ID „${v}“ ist doppelt.`);
    seen.add(v);
  };
  const oneOf = (v, options, where) => check(options.includes(v), where, `muss ${options.join(' oder ')} sein.`);
  const pair = (v, where, min, max) => {
    const ok = Array.isArray(v) && v.length === 2 && isInt(v[0], min, max) && isInt(v[1], min, max) && v[0] <= v[1];
    return check(ok, where, `muss [von, bis] mit ganzen Zahlen von ${min} bis ${max} sein (von ≤ bis).`) ? [v[0], v[1]] : null;
  };

  check(raw.schemaVersion === 1, 'Plan, schemaVersion', 'muss 1 sein.');
  name(raw.name, 'Plan, name');

  const exerciseIds = new Set();
  const exercises = list(raw.exercises, 'Plan, exercises', 1, LIMITS.exercises).map((source, i) => {
    let at = `Übung ${i + 1}`;
    const e = object(source, at);
    if (!e) return null;
    if (isText(e.name, LIMITS.name, 1)) at += ` („${e.name}“)`;
    id(e.id, `${at}, id`, exerciseIds);
    name(e.name, `${at}, name`);
    const loadType = e.loadType ?? 'external';
    const metric = e.metric ?? 'reps';
    const progression = e.progression ?? 'classic';
    oneOf(loadType, LOAD_TYPES, `${at}, loadType`);
    oneOf(metric, METRICS, `${at}, metric`);
    oneOf(progression, PROGRESSIONS, `${at}, progression`);
    const range = pair(e.range, `${at}, range`, 1, LIMITS.range);
    const cardio = isCardio({ metric });
    if (cardio) {
      oneOf(loadType, ['external'], `${at}, loadType`);
      check(!range || (range[0] === range[1] && range[1] <= LIMITS.minutes), `${at}, range`,
        `muss bei Minuten zweimal dieselbe Zahl von 1 bis ${LIMITS.minutes} sein.`);
    }
    const restSeconds = e.restSeconds ?? 120;
    check(isInt(restSeconds, 0, LIMITS.rest), `${at}, restSeconds`, `muss eine ganze Zahl von 0 bis ${LIMITS.rest} sein.`);
    const startWeight = e.startWeight ?? 0;
    check(isNumber(startWeight, 0, LIMITS.weight), `${at}, startWeight`, `muss eine Zahl von 0 bis ${LIMITS.weight} sein.`);
    const weightStep = e.weightStep ?? null;
    check(weightStep === null || (isNumber(weightStep, 0, LIMITS.weightStep) && weightStep > 0), `${at}, weightStep`,
      `muss eine positive Zahl bis ${LIMITS.weightStep} sein.`);

    let weights = null;
    if (e.weights != null) {
      weights = list(e.weights, `${at}, weights`, 1, 200);
      // 0 is meaningful as added load or assistance, but not as an external weight.
      const min = loadType === 'external' ? Number.MIN_VALUE : 0;
      check(weights.every((w, j) => isNumber(w, min, LIMITS.weight) && (j === 0 || w > weights[j - 1])),
        `${at}, weights`, `muss aufsteigende, positive Zahlen bis ${LIMITS.weight} enthalten.`);
    }

    // Numbers of sets; older plans hold a list with one item per set.
    const length = (v) => (Array.isArray(v) && v.every(isObject) ? v.length : v);
    const items = (n) => Array.from({ length: n }, () => ({}));
    const warmupCount = length(e.warmup ?? 0);
    // Older lists could be longer than the number allowed now.
    const warmup = check(isInt(warmupCount, 0, Array.isArray(e.warmup) ? 10 : LIMITS.warmup), `${at}, warmup`,
      `muss eine ganze Zahl von 0 bis ${LIMITS.warmup} sein.`)
      ? items(warmupCount)
      : [];
    const setCount = length(e.sets);
    const sets = check(isInt(setCount, 1, LIMITS.sets), `${at}, sets`, `muss eine ganze Zahl von 1 bis ${LIMITS.sets} sein.`) ? items(setCount) : [];
    const note = e.note ?? '';
    check(isText(note, LIMITS.note), `${at}, note`, `muss ein Text mit höchstens ${LIMITS.note} Zeichen sein.`);

    // A walk has no rest, warm-ups or weight steps, whatever the file says.
    return { id: e.id, name: e.name, loadType, metric, progression, range, startWeight, sets, note,
      ...(cardio ? { restSeconds: 0, weightStep: null, weights: null, warmup: [] }
        : { restSeconds, weightStep, weights, warmup }) };
  });

  const known = (v, where) => check(typeof v === 'string' && exerciseIds.has(v), where, 'verweist auf keine vorhandene Übung.');
  const routineIds = new Set();
  const routines = list(raw.routines, 'Plan, routines', 1, LIMITS.routines).map((source, i) => {
    const at = `Routine ${i + 1}`;
    const r = object(source, at);
    if (!r) return null;
    id(r.id, `${at}, id`, routineIds);
    name(r.name, `${at}, name`);
    const blocks = list(r.blocks, `${at}, blocks`, 1, LIMITS.blocks).map((source2, j) => {
      const blockAt = `${at}, Block ${j + 1}`;
      const b = object(source2, blockAt);
      if (!b) return null;
      const slots = list(b.slots, `${blockAt}, slots`, 1, LIMITS.slots).map((source3, k) => {
        const slotAt = `${blockAt}, Slot ${k + 1}`;
        const s = object(source3, slotAt);
        if (!s) return null;
        known(s.exerciseId, `${slotAt}, exerciseId`);
        const alternatives = list(s.alternatives ?? [], `${slotAt}, alternatives`, 0, LIMITS.alternatives);
        alternatives.forEach((a) => known(a, `${slotAt}, alternatives`));
        check(new Set([s.exerciseId, ...alternatives]).size === alternatives.length + 1,
          `${slotAt}, alternatives`, 'enthält eine Übung doppelt.');
        const setCount = s.setCount ?? null;
        check(setCount === null || isInt(setCount, 1, LIMITS.sets), `${slotAt}, setCount`,
          `muss eine ganze Zahl von 1 bis ${LIMITS.sets} sein.`);
        return { exerciseId: s.exerciseId, alternatives, setCount };
      });
      return { slots };
    });
    return { id: r.id, name: r.name, blocks };
  });

  if (errors.length) return { ok: false, errors };
  return { ok: true, plan: { schemaVersion: 1, name: raw.name, exercises, routines } };
}

/**
 * The plan as it is imported: numbers of sets, nothing empty, one exercise or block per line.
 * @param {Plan} plan @returns {string}
 */
export function planToJson(plan) {
  const json = (v) => JSON.stringify(v, (key, value) => (value === null ? undefined : value));
  const exercises = plan.exercises.map((e) =>
    `    ${json({ ...e, warmup: Math.min(e.warmup.length, LIMITS.warmup), sets: e.sets.length })}`);
  const routines = plan.routines.map((r) => {
    const blocks = r.blocks.map((b) => `      ${json(b)}`);
    return `    {"id":${json(r.id)},"name":${json(r.name)},"blocks":[\n${blocks.join(',\n')}\n    ]}`;
  });
  const text = `{\n  "schemaVersion": 1,\n  "name": ${json(plan.name)},\n  "exercises": [\n${exercises.join(',\n')}\n  ],\n`
    + `  "routines": [\n${routines.join(',\n')}\n  ]\n}`;
  // Backticks only occur inside strings, where the escape means the same.
  return text.replaceAll('`', '\\u0060');
}

// ---------- Notes ----------

/**
 * The plan of data written by a version that kept notes only in the trainings: each exercise gets the note of
 * its newest entry, if that has one. The running workout is the newest. Returns the same plan if nothing changes.
 * @param {Plan | null} plan @param {Session[]} sessions @param {Active | null} [active] @returns {Plan | null}
 */
export function takeNotes(plan, sessions, active = null) {
  if (!plan) return plan;
  const newest = new Map();
  for (const session of [...(active ? [active.session] : []), ...sortedByStart(sessions)]) {
    for (const { exerciseId, note } of entriesOf(session)) if (!newest.has(exerciseId)) newest.set(exerciseId, note);
  }
  let changed = false;
  const exercises = plan.exercises.map((exercise) => {
    const note = newest.get(exercise.id)?.slice(0, LIMITS.note);
    if (!note?.trim() || note === exercise.note) return exercise;
    changed = true;
    return { ...exercise, note };
  });
  return changed ? { ...plan, exercises } : plan;
}

// ---------- Backup ----------

/**
 * @param {{ plan: Plan | null, sessions: Session[], active: Active | null, muscles?: Muscles }} data
 * @param {string} nowISO
 */
export function createBackup({ plan, sessions, active, muscles }, nowISO) {
  return {
    type: BACKUP_TYPE, schemaVersion: 1, createdAt: nowISO, plan, sessions,
    planNotes: true, // the notes of the plan are up to date, see takeNotes
    active: active && { session: dropOwnMarks(structuredClone(active.session)) }, ...(muscles && { muscles }),
  };
}

// The readers below return a fresh object, or throw a German message naming the location.
// Limits are generous on purpose: everything the app itself can produce must restore.

function need(ok, where) {
  if (!ok) throw new BackupError(`${where}: ungültiger oder fehlender Wert.`);
}
class BackupError extends Error {}

const readObject = (v, where) => (need(isObject(v), where), v);
const readList = (v, where, read) => {
  need(Array.isArray(v) && v.length <= 100000, where);
  return Array.from(v, (item, i) => read(item, `${where}[${i + 1}]`));
};
const text = (v, where, min = 0) => (need(isText(v, 100000, min), where), v);
const number = (v, where) => (need(isNumber(v), where), v);
const oneOf = (v, options, where) => (need(options.includes(v), where), v);
const nullable = (v, where, read) => (v === null || v === undefined ? null : read(v, where));
const readPair = (v, where) => {
  need(Array.isArray(v) && v.length === 2, where);
  return [number(v[0], where), number(v[1], where)];
};
const readRir = (v, where) => nullable(v, where, () => oneOf(v, [0, 1, 2], where));

function readSet(raw, at) {
  const s = readObject(raw, at);
  return {
    type: oneOf(s.type, ['warmup', 'work'], `${at}.type`),
    weight: number(s.weight, `${at}.weight`),
    value: number(s.value, `${at}.value`),
    rir: readRir(s.rir, `${at}.rir`),
    done: oneOf(s.done, [true, false], `${at}.done`),
    action: nullable(s.action, `${at}.action`, (v, w) => oneOf(v, ACTIONS, w)),
    suggestion: nullable(s.suggestion, `${at}.suggestion`, (v, w) => {
      const p = readObject(v, w);
      return { weight: number(p.weight, `${w}.weight`), value: number(p.value, `${w}.value`) };
    }),
    previous: nullable(s.previous, `${at}.previous`, (v, w) => {
      const p = readObject(v, w);
      return { weight: number(p.weight, `${w}.weight`), value: number(p.value, `${w}.value`), rir: readRir(p.rir, `${w}.rir`) };
    }),
  };
}

function readEntry(raw, at) {
  const e = readObject(raw, at);
  return {
    exerciseId: text(e.exerciseId, `${at}.exerciseId`, 1),
    exerciseName: text(e.exerciseName, `${at}.exerciseName`),
    loadType: oneOf(e.loadType, LOAD_TYPES, `${at}.loadType`),
    metric: oneOf(e.metric, METRICS, `${at}.metric`),
    range: readPair(e.range, `${at}.range`),
    restSeconds: number(e.restSeconds, `${at}.restSeconds`),
    plannedSets: number(e.plannedSets, `${at}.plannedSets`),
    note: text(e.note, `${at}.note`),
    sets: readList(e.sets, `${at}.sets`, readSet),
  };
}

function readSlot(raw, at) {
  const s = readObject(raw, at);
  const entry = readEntry(s.entry, `${at}.entry`);
  const options = readList(s.options, `${at}.options`, (v, w) => text(v, w, 1));
  need(options.includes(entry.exerciseId), `${at}.options`);
  return { options, setCount: nullable(s.setCount, `${at}.setCount`, number), entry };
}

// The AI summary of a training. Anything but a complete one is dropped: it can be asked for again.
function readAi(raw) {
  const ok = isObject(raw) && ['strong', 'watch', 'next'].every((key) => isText(raw[key], 1000, 1)) && isText(raw.model, 100);
  if (!ok) return {};
  const change = readChange(raw.change);
  return { ai: { strong: raw.strong, watch: raw.watch, next: raw.next, model: raw.model, ...(change && { change }) } };
}

function readChange(raw) {
  if (!isObject(raw) || !['sets', 'rest', 'range'].includes(raw.kind)) return null;
  const { exerciseId, kind, value, to } = raw;
  if (!isText(exerciseId, LIMITS.id, 1) || !isInt(value, 0, LIMITS.range)) return null;
  if (kind === 'sets' && isInt(raw.from, 1, LIMITS.sets)) return { exerciseId, kind, value, from: raw.from };
  if (kind !== 'range') return { exerciseId, kind, value };
  return isInt(to, 0, LIMITS.range) ? { exerciseId, kind, value, to } : null;
}

function readSession(raw, at) {
  const s = readObject(raw, at);
  need(s.schemaVersion === 1, `${at}.schemaVersion`);
  const date = (v, w) => (need(isDate(v), w), v);
  return {
    schemaVersion: 1,
    id: text(s.id, `${at}.id`, 1),
    startedAt: date(s.startedAt, `${at}.startedAt`),
    endedAt: nullable(s.endedAt, `${at}.endedAt`, date),
    planName: text(s.planName, `${at}.planName`),
    routineId: text(s.routineId, `${at}.routineId`),
    routineName: text(s.routineName, `${at}.routineName`),
    bodyweight: nullable(s.bodyweight, `${at}.bodyweight`, number),
    // Only says that something was cut: without a sound value the training is taken as a full one.
    ...(isInt(s.minutes, 15, 180) && { minutes: s.minutes }),
    blocks: readList(s.blocks, `${at}.blocks`, (b, w) => ({ slots: readList(readObject(b, w).slots, `${w}.slots`, readSlot) })),
    ...readAi(s.ai),
  };
}

function readActive(raw, at, plan) {
  const a = readObject(raw, at);
  const session = readSession(a.session, `${at}.session`);
  // Drop alternatives the restored plan does not know, so the UI cannot switch to a missing exercise.
  const known = new Set(plan?.exercises.map((e) => e.id));
  for (const slot of session.blocks.flatMap((b) => b.slots)) {
    slot.options = slot.options.filter((id) => id === slot.entry.exerciseId || known.has(id));
  }
  return { session };
}

// The user's own muscle choice per exercise id.
function readMuscles(raw, at) {
  return Object.fromEntries(Object.entries(readObject(raw, at)).map(([id, value]) => {
    const where = `${at}.${id}`;
    need(id.length > 0 && !RESERVED_IDS.includes(id), where);
    const m = readObject(value, where);
    const names = (v, w) => readList(v, w, (name, x) => oneOf(name, MUSCLES, x));
    const primary = names(m.primary, `${where}.primary`);
    const secondary = names(m.secondary, `${where}.secondary`);
    need(new Set([...primary, ...secondary]).size === primary.length + secondary.length, where);
    return [id, { primary, secondary }];
  }));
}

/** Sessions to add, from a history file or from a backup; everything else in it is ignored. */
export function validateHistory(raw) {
  if (!isObject(raw) || ![HISTORY_TYPE, BACKUP_TYPE].includes(raw.type)) {
    return { ok: false, errors: ['Trainings: Das ist keine Datei mit Trainings dieser App.'] };
  }
  const result = validateBackup({ ...raw, type: BACKUP_TYPE, plan: null, active: null, muscles: null });
  return result.ok ? { ok: true, sessions: result.data.sessions } : result;
}

export function validateBackup(raw) {
  const fail = (...errors) => ({ ok: false, errors });
  try {
    if (!isObject(raw) || raw.type !== BACKUP_TYPE) return fail('Sicherung: Das ist keine Sicherungsdatei dieser App.');
    if (raw.schemaVersion !== 1) return fail('Sicherung: Diese Version wird nicht unterstützt.');

    let plan = null;
    if (raw.plan != null) {
      const result = validatePlan(raw.plan);
      if (!result.ok) return { ok: false, errors: result.errors };
      plan = result.plan;
    }
    const sessions = readList(raw.sessions, 'sessions', readSession);
    need(new Set(sessions.map((s) => s.id)).size === sessions.length, 'sessions (doppelte ID)');
    const active = nullable(raw.active, 'active', (v, w) => readActive(v, w, plan));
    // Older backups have none; the key then stays away, so that restoring keeps the device's choice.
    const muscles = raw.muscles == null ? null : readMuscles(raw.muscles, 'muscles');
    if (raw.planNotes !== true) plan = takeNotes(plan, sessions, active);
    return { ok: true, data: { plan, sessions, active, ...(muscles && { muscles }) } };
  } catch (error) {
    return fail(error instanceof BackupError ? error.message : 'Sicherung: Datei konnte nicht gelesen werden.');
  }
}

// ---------- CSV ----------

const CSV_HEADER = 'session_id;date;start;duration_min;routine;bodyweight_kg;block;exercise_id;exercise;load_type;' +
  'set_no;set_type;weight_kg;reps;seconds;rir;note;minutes;speed_level';

export const two = (n) => String(n).padStart(2, '0');
export const localDate = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

const decimal = (n) => (n == null ? '' : n.toLocaleString('de-DE',
  { minimumFractionDigits: 1, maximumFractionDigits: 2, useGrouping: false }));

const quote = (cell) => (/[;"\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
// Neutralise spreadsheet formulas in free text.
const safe = (value) => (/^[=+\-@]/.test(value) ? `'${value}` : String(value));

/** @param {Session[]} sessions @returns {string} */
export function sessionsToCsv(sessions) {
  const rows = [CSV_HEADER];
  for (const session of oldestFirst(sessions)) {
    const start = new Date(session.startedAt);
    const duration = session.endedAt ? Math.round((Date.parse(session.endedAt) - start.getTime()) / 60000) : '';
    session.blocks.forEach((block, b) => {
      for (const { entry } of block.slots) {
        const counts = { warmup: 0, work: 0 };
        for (const set of entry.sets) {
          if (!set.done) continue;
          counts[set.type] += 1;
          const seconds = entry.metric === 'seconds';
          const cardio = isCardio(entry);
          const value = String(set.value).replace('.', ',');
          rows.push([
            safe(session.id), localDate(start), `${two(start.getHours())}:${two(start.getMinutes())}`, duration,
            safe(session.routineName), decimal(session.bodyweight), b + 1,
            safe(entry.exerciseId), safe(entry.exerciseName), entry.loadType,
            counts[set.type], set.type, cardio ? '' : decimal(set.weight),
            seconds || cardio ? '' : value, seconds ? value : '',
            set.rir ?? '', safe(entry.note),
            // At the end, so that older readers find their columns where they were.
            cardio ? value : '', cardio && set.weight ? decimal(set.weight) : '',
          ].map((cell) => quote(String(cell))).join(';'));
        }
      }
    });
  }
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

export const backupFilename = (date) => `workout-backup-${localDate(date)}.json`;
export const csvFilename = (date) => `workout-log-${localDate(date)}.csv`;
