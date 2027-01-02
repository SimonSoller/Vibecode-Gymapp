// Which muscles an exercise trains, the weekly work sets per muscle and what the body figure shows. Pure, like stats.js.
import { DAY, entriesOf, isCardio, newestFirst } from './sessions.js';

/** @typedef {import('./types.js').MuscleChoice} MuscleChoice */
/** @typedef {import('./types.js').Muscles} Muscles */
/** @typedef {import('./types.js').Session} Session */

const WEEK = 7 * DAY;
const FRONT = 'Vordere Schulter';
const SIDE = 'Seitliche Schulter';
const REAR = 'Hintere Schulter';

/** Muscle -> area of the radar. */
export const AREA = {
  Latissimus: 'Rücken', 'Oberer Rücken': 'Rücken', 'Unterer Rücken': 'Rücken', Brust: 'Brust', Bauch: 'Rumpf',
  'Seitlicher Bauch': 'Rumpf', [FRONT]: 'Schultern', [SIDE]: 'Schultern', [REAR]: 'Schultern', Bizeps: 'Arme',
  Trizeps: 'Arme', Unterarme: 'Arme', Quadrizeps: 'Beine', Beinbeuger: 'Beine', Gesäß: 'Beine', Waden: 'Beine', Adduktoren: 'Beine',
};
export const MUSCLES = Object.keys(AREA);
export const AREAS = [...new Set(Object.values(AREA))];

// [pattern for the lower case name, primary, secondary]. The first match wins, so special cases come first
// and the chest presses last: "bench" is part of many other names.
/** @type {[RegExp, string[], string[]?][]} */
const RULES = [
  [/handgelenk|wrist|unterarm.?curl|forearm.?curl|farmer/, ['Unterarme']],
  [/waden|calf|calves/, ['Waden']],
  [/glute.?ham/, ['Gesäß'], ['Beinbeuger', 'Unterer Rücken']],
  [/nordic/, ['Beinbeuger'], ['Gesäß', 'Unterer Rücken']],
  [/beinbeug|bein.?curl|leg.?curl|hamstring.?curl/, ['Beinbeuger']],
  [/(reverse|umgekehrt).*curl/, ['Unterarme'], ['Bizeps']],
  [/(seit|side).*(plank|stütz|bend|beuge|crunch)|russian.?twist|wood.?chop|holzhack|(torso|rumpf).?rotation|pallof|oblique|schräge.*(crunch|bauch)/,
    ['Seitlicher Bauch']],
  [/(reverse|umgekehrt|vorgebeugt|bent.?over).*(fl(y|ie|iegende)|butterfly|pec|seitheb|lateral.?raise)|(butterfly|fliegende|pec.?deck|fly|flys|flyes|seitheben).*(reverse|umgekehrt|vorgebeugt)|rear.?delt|face.?pull|hintere.? ?schulter/,
    [REAR], ['Oberer Rücken']],
  [/(seit|side|lateral).*(beinheb|leg.?raise)|abdu[ck]t/, ['Gesäß']],
  [/addu[ck]t/, ['Adduktoren']],
  [/seitheb|lateral.?raise|side.?raise/, [SIDE]],
  [/frontheb|front.?raise|(innen|internal).?rotation/, [FRONT]],
  [/(außen|external).?rotation/, [REAR]],
  [/upright|aufrecht.*rudern|rudern.*aufrecht/, [SIDE], ['Oberer Rücken']],
  [/shrug|schulterheb/, ['Oberer Rücken']],
  [/rudern|\brows?\b/, ['Oberer Rücken'], ['Latissimus', 'Bizeps', REAR, 'Unterarme']],
  [/(chest|brust).?dip/, ['Brust'], ['Trizeps', FRONT]],
  [/dips\b|\bdip\b|dip.?(maschine|machine)/, ['Trizeps'], ['Brust', FRONT]],
  [/(\beng(e|es|er)?\b|close.?grip).*(bankdr|bench)|(bankdr|bench).*(\beng\b|close.?grip)/, ['Trizeps'], ['Brust', FRONT]],
  [/straight.?arm|pull.?over|überz[uü]g/, ['Latissimus']],
  [/trizeps|triceps|push.?down|skull.?crusher|stirndr|french.?press/, ['Trizeps']],
  [/schulterdr|schulterpress|shoulder.?press|overhead.?press|überkopfdr|military|arnold|nackendr|push.?press|landmine.?press/,
    [FRONT], [SIDE, 'Trizeps']],
  [/klimm|latzug|latzieh|lat.?pull|pull.?down|pull.?up|chin.?up/, ['Latissimus'], ['Bizeps', 'Oberer Rücken', 'Unterarme']],
  [/crunch|sit.?up/, ['Bauch'], ['Seitlicher Bauch']],
  [/plank|unterarmst|bauch(?!lage)|beinheb|leg.?raise|knieheb|knee.?raise|toes.?to.?bar|ab.?(wheel|roll)|rollout|hollow|dead.?bug/,
    ['Bauch']],
  [/bizeps|biceps|curl/, ['Bizeps'], ['Unterarme']],
  [/hyper|back.?ext|rückenstreck|rückenheb|good.?morning/, ['Unterer Rücken'], ['Gesäß', 'Beinbeuger']],
  [/kreuzheb|deadlift|\brdl\b/, ['Beinbeuger'], ['Gesäß', 'Unterer Rücken', 'Unterarme']],
  [/beinpress|leg.?press|squat|kniebeug|ausfall|lunge|step.?up|wall.?sit|wandsitz/, ['Quadrizeps'], ['Gesäß']],
  [/beinstreck|leg.?ext/, ['Quadrizeps']],
  [/kick|hip.?thrust|glute|hüftheb|beckenheb|pull.?through|swing/, ['Gesäß'], ['Beinbeuger']],
  [/fliegende|butterfly|pec.?deck|\bfl(y|ys|yes|ies)\b|cross.?over/, ['Brust']],
  [/brustpress|brustdr|bankdr|bankpress|bench|chest.?press|incline.*press|schrägbank|liegest|push.?up/,
    ['Brust'], ['Trizeps', FRONT]],
];

/**
 * {primary, secondary}, or null if unknown. An override of the exercise wins over its name.
 * @param {string} exerciseId @param {string} name @param {Muscles} [overrides] @returns {MuscleChoice | null}
 */
export function musclesOf(exerciseId, name, overrides = {}) {
  if (Object.hasOwn(overrides, exerciseId)) return overrides[exerciseId];
  const lower = name.normalize().toLowerCase();
  const [, primary, secondary = []] = RULES.find(([pattern]) => pattern.test(lower)) ?? [];
  return primary ? { primary: [...primary], secondary: [...secondary] } : null;
}

const zeros = (keys) => Object.fromEntries(keys.map((key) => [key, 0]));
// A walk trains no muscle group: it is neither counted nor „nicht erkannt“.
const workSets = (entry) => (isCardio(entry) ? 0
  : entry.sets.filter((s) => s.type === 'work' && s.done && s.value > 0).length);

// Sessions of one time span as sets per week. A secondary muscle counts half a set,
// and an area gets each set only once, with the highest weight among its muscles.
function count(sessions, overrides, weeks) {
  const areas = zeros(AREAS);
  const muscles = zeros(MUSCLES);
  const unknown = new Map();
  for (const entry of sessions.flatMap(entriesOf)) {
    const sets = workSets(entry);
    if (!sets) continue;
    const found = musclesOf(entry.exerciseId, entry.exerciseName, overrides);
    if (!found) {
      unknown.set(entry.exerciseId, entry.exerciseName);
      continue;
    }
    const highest = {};
    /** @type {[string[], number][]} */
    const roles = [[found.primary, 1], [found.secondary, 0.5]];
    for (const [list, weight] of roles) {
      for (const muscle of list) {
        muscles[muscle] += (sets * weight) / weeks;
        highest[AREA[muscle]] = Math.max(highest[AREA[muscle]] ?? 0, weight);
      }
    }
    for (const [area, weight] of Object.entries(highest)) areas[area] += (sets * weight) / weeks;
  }
  return { areas, muscles, unknown: [...unknown].map(([id, name]) => ({ id, name })) };
}

/**
 * Work sets per week of the last `days` days (null: everything) and of the equally long time before,
 * which is null without any training in it: {current, previous, unknown}.
 * @param {Session[]} sessions @param {Muscles} overrides @param {number} nowMs @param {number | null} days
 */
export function weeklySets(sessions, overrides, nowMs, days) {
  const times = sessions.map((s) => Date.parse(s.startedAt));
  const first = times.reduce((a, b) => Math.min(a, b), nowMs);
  const start = days === null ? -Infinity : nowMs - days * DAY;
  // Time before the first training ever does not count, so that new users see real numbers.
  const weeks = (from, to) => Math.max(1, (to - Math.max(from, first)) / WEEK);
  const between = (from, to) => sessions.filter((s, i) => times[i] >= from && times[i] < to);
  const { unknown, ...current } = count(between(start, Infinity), overrides, weeks(start, nowMs));
  let previous = null;
  if (days !== null) {
    const from = start - days * DAY;
    const earlier = between(from, start);
    if (earlier.length) {
      const { unknown: ignored, ...counted } = count(earlier, overrides, weeks(from, start));
      previous = counted;
    }
  }
  return { current, previous, unknown };
}

/**
 * Level 0 to 4 of the body figure for a muscle's sets per week, relative to the most trained muscle (`max`):
 * 0 for nothing, else 1 to 4 by quarters of `max`, a border belonging to the lower level.
 * @param {number} perWeek @param {number} max @returns {number}
 */
export function level(perWeek, max) {
  if (perWeek <= 0 || max <= 0) return 0;
  // The margin keeps a floating point error from lifting a value on a border.
  return Math.min(4, Math.max(1, Math.ceil((perWeek / max) * 4 - 1e-9)));
}

/**
 * {last, exercises} of one muscle: the start of the latest training of all that included it (or null), and
 * the exercises [{id, name, sets}] that trained it in the last `days` days (null: ever), most sets first.
 * @param {Session[]} sessions
 * @param {Muscles} overrides
 * @param {number} nowMs
 * @param {number | null} days
 * @param {string} muscle
 */
export function muscleInfo(sessions, overrides, nowMs, days, muscle) {
  const start = days === null ? -Infinity : nowMs - days * DAY;
  const exercises = new Map();
  let last = null;
  for (const session of [...sessions].sort(newestFirst)) {
    for (const entry of entriesOf(session)) {
      const sets = workSets(entry);
      const found = sets && musclesOf(entry.exerciseId, entry.exerciseName, overrides);
      if (!found || ![...found.primary, ...found.secondary].includes(muscle)) continue;
      last ??= session.startedAt;
      if (Date.parse(session.startedAt) < start) continue;
      const known = exercises.get(entry.exerciseId) ?? { id: entry.exerciseId, name: entry.exerciseName, sets: 0 };
      exercises.set(entry.exerciseId, { ...known, sets: known.sets + sets });
    }
  }
  return { last, exercises: [...exercises.values()].sort((a, b) => b.sets - a.sets) };
}

/**
 * Figure levels of exercises [{id, name}] without counting sets: 4 for a primary muscle, 2 for a secondary one.
 * @param {{ id: string, name: string }[]} exercises @param {Muscles} overrides
 */
export function roleLevels(exercises, overrides) {
  const levels = {};
  for (const { id, name } of exercises) {
    const found = musclesOf(id, name, overrides);
    for (const muscle of found?.secondary ?? []) levels[muscle] ??= 2;
    for (const muscle of found?.primary ?? []) levels[muscle] = 4;
  }
  return levels;
}
