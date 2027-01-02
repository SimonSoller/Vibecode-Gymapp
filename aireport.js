// The texts for an AI. The one to share: task, explanations, evaluation, recent trainings and plan. The one behind
// the summary of a training: that training alone, without anything about the person. Pure.
import { changeable, placeOf } from './advice.js';
import { localDate, planToJson, two } from './formats.js';
import { formatNumber, formatSet } from './logic.js';
import { MUSCLES, musclesOf, weeklySets } from './muscles.js';
import { getHistory, plannedCount, suggestSets } from './progression.js';
import { DAY, entriesOf, exerciseIds, isCardio, lastBodyweight, newestFirst, oldestFirst } from './sessions.js';
import { exerciseStats, sessionSummary } from './stats.js';

/** @typedef {import('./types.js').Muscles} Muscles */
/** @typedef {import('./types.js').Plan} Plan */
/** @typedef {import('./types.js').Session} Session */

const PERIOD_DAYS = 91;
const FEW = 5; // fewer trainings than this in the period:
const FALLBACK = 10; // show this many instead

export const aiReportFilename = (date) => `training-fuer-ki-${localDate(date)}.txt`;

const date = (iso) => {
  const d = new Date(iso);
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
};
// Free text stays on its line and cannot open or close a code block.
const clean = (text) => text.replace(/\s+/g, ' ').replace(/`{3,}/g, "'''").trim();
const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const tenth = (n) => formatNumber(Math.round(n * 10) / 10);

const TASK = 'Du bist ein erfahrener Krafttrainer. Werte mein Training aus: was läuft gut, was fällt auf '
  + '(Stagnation, Umfang je Muskel, Wiederholungsbereiche, Regelmäßigkeit)? Schlag höchstens fünf konkrete '
  + 'Änderungen vor, jeweils mit Grund. Frag nach, wenn dir etwas Wichtiges fehlt, zum Beispiel Ziel, '
  + 'Beschwerden oder Zeit pro Woche. Gib einen geänderten Plan erst aus, wenn ich zustimme: dann vollständig '
  + 'als JSON im Format unten, und lass die `id` bestehender Übungen unverändert, sonst verliert die App den Verlauf.';

const READING = [
  'Lasten: „20 kg“ ist das bewegte Gewicht, „KG + 10 kg“ Körpergewicht plus Zusatzgewicht, „−30 kg“ eine '
    + 'Unterstützung (weniger Unterstützung ist schwerer), „-“ heißt ohne Gewicht oder Zusatzgewicht.',
  '„× 8“ sind Wiederholungen, „× 30 s“ Sekunden.',
  '„@1“ ist eine Wiederholung in Reserve (RIR), „@0“ keine, „@2“ heißt 2 oder mehr. Ohne „@“ wurde nichts eingetragen.',
  'Gezählt werden nur erledigte Arbeitssätze, Aufwärmsätze fehlen.',
  'Vom Körpergewicht zählt nur der bewegte Anteil: Knieliegestütz 50 %, Liegestütz 65 %, Hyperextension, '
    + 'Rückenstrecker, Sit-up, Crunch und Glute Ham Raise 60 %, Nordic Curl 90 %, alle anderen 100 %.',
  'Maximalkraft ist das geschätzte 1RM nach Epley: Last × (1 + Wiederholungen / 30).',
  'Progression „classic“: Die Sätze wechseln gemeinsam auf das höhere Gewicht, wenn der erste die Obergrenze '
    + 'des Bereichs erreicht und die anderen dort mithalten können; ein Satz über dem Bereich steigt auch allein.',
  'Progression „dynamic“: Jeder Satz steigt für sich, wenn er die Obergrenze erreicht und das höhere Gewicht '
    + 'nicht zu schwer ist; sonst kommen erst mehr Wiederholungen.',
  'Vorgeschlagene Wiederholungen sind ein Minimum: Ein Satz geht weiter bis zum Ziel-RIR, im letzten '
    + 'Arbeitssatz 0, davor 0–1.',
  '„30 Min. · Stufe 5,5“ ist Gehen (etwa auf dem Laufband): Minuten und Geschwindigkeitsstufe. Dafür gibt es '
    + 'keine Steigerung, keine RIR und keine Bestleistungen.',
];

const FORMAT = [
  '`schemaVersion` ist 1, `name` ein Text mit 1 bis 100 Zeichen, `exercises` hat 1 bis 200, `routines` 1 bis 50 Einträge.',
  'Übung: `id` (eindeutig, 1 bis 64 Zeichen), `name`, `loadType` (external, bodyweight, assisted), `metric` '
    + '(reps, seconds, minutes), `progression` (classic, dynamic), `range` [von, bis] als ganze Zahlen von 1 bis 3600, '
    + '`restSeconds` 0 bis 3600, `startWeight` 0 bis 2000 (bei assisted die Unterstützung), wahlweise `weightStep` '
    + '(über 0 bis 500) oder `weights` (aufsteigende Liste vorhandener Gewichte), `warmup` Anzahl Aufwärmsätze 0 '
    + 'bis 5 (Gewichte berechnet die App), `sets` Anzahl Arbeitssätze 1 bis 20, `note` bis 1000 Zeichen.',
  'Gehen: `metric` minutes, `loadType` external, `range` zweimal die geplanten Minuten, etwa [30, 30] (1 bis '
    + '300), `sets` meist 1, `restSeconds` 0, ohne `warmup`, `weightStep` und `weights`. Das „Gewicht“ eines Satzes '
    + '(auch `startWeight`) ist die Geschwindigkeitsstufe, 0 heißt keine Angabe.',
  'Routine: `id`, `name`, `blocks` (1 bis 50) mit `slots` (1 bis 10; mehrere sind ein Supersatz). Slot: '
    + '`exerciseId`, wahlweise `alternatives` (bis 10 andere Übungs-IDs) und `setCount` (1 bis 20, weniger Sätze '
    + 'nur in dieser Routine).',
];

const metricText = {
  e1rm: ['Maximalkraft', (v) => `${tenth(v)} kg`],
  reps: ['Wiederholungen', (v) => `${formatNumber(v)} Wdh`],
  seconds: ['Längster Satz', (v) => `${formatNumber(v)} s`],
};

function overview(sessions, muscles) {
  return exerciseStats(sessions).map((e) => {
    const [first, last] = [e.points[0], e.points.at(-1)];
    if (isCardio(e)) {
      const count = e.points.length === 1 ? `1 Training am ${date(first.startedAt)}`
        : `${e.points.length} Trainings, ${date(first.startedAt)} bis ${date(last.startedAt)}`;
      return `- ${clean(e.name)}: ${count}; zuletzt ${doneWork(last.sets).map((s) => setText(e, s)).join(', ')}`;
    }
    const [label, format] = metricText[e.metrics[0]];
    const best = e.records[e.metrics[0]];
    const found = musclesOf(e.id, e.name, muscles);
    const names = found ? [found.primary.join(', '), found.secondary.length && `nebenbei ${found.secondary.join(', ')}`]
      .filter(Boolean).join('; ') : '';
    const course = e.points.length === 1
      ? `1 Training am ${date(first.startedAt)}; ${label} ${format(best.value)}`
      : `${e.points.length} Trainings, ${date(first.startedAt)} bis ${date(last.startedAt)}; `
        + `${label} ${format(first.values[e.metrics[0]])} → ${format(last.values[e.metrics[0]])}, `
        + `Bestwert ${format(best.value)} am ${date(best.startedAt)}; `
        + (e.stagnating ? 'stagniert' : 'stagniert nicht');
    return `- ${clean(e.name)}: ${course}; Muskeln: ${names || 'nicht erkannt'}`;
  });
}

function volume(sessions, muscles, nowMs) {
  const month = weeklySets(sessions, muscles, nowMs, 28);
  const quarter = weeklySets(sessions, muscles, nowMs, PERIOD_DAYS);
  const trained = MUSCLES.filter((m) => quarter.current.muscles[m] || month.current.muscles[m]);
  const untrained = MUSCLES.filter((m) => !trained.includes(m));
  return [
    'Hauptmuskel zählt 1, nebenbei trainierter 0,5. Angegeben: letzte 4 Wochen / letzte 3 Monate.',
    ...trained.map((m) => `- ${m}: ${tenth(month.current.muscles[m])} / ${tenth(quarter.current.muscles[m])}`),
    untrained.length > 0 && `Nicht trainiert in 3 Monaten: ${untrained.join(', ')}`,
    quarter.unknown.length > 0 && `Nicht zugeordnet und nicht mitgezählt: ${quarter.unknown.map((e) => clean(e.name)).join(', ')}`,
  ];
}

function trainings(sessions, nowMs) {
  const newest = [...sessions].sort(newestFirst);
  const recent = newest.filter((s) => Date.parse(s.startedAt) >= nowMs - PERIOD_DAYS * DAY);
  const shown = recent.length < FEW ? newest.slice(0, FALLBACK) : recent;
  const left = sessions.length - shown.length;
  const notes = new Map(); // notes are carried over from training to training: print each only once
  const lines = shown.flatMap((session) => {
    const minutes = session.endedAt
      ? Math.max(0, Math.round((Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 60000))
      : null;
    const head = [
      date(session.startedAt),
      clean(session.routineName),
      minutes !== null && `${minutes} min`,
      session.minutes && `absichtlich auf ${session.minutes} min gekürzt`,
      session.bodyweight !== null && `Körpergewicht ${formatNumber(session.bodyweight)} kg`,
    ].filter(Boolean).join(' · ');
    const exercises = session.blocks.flatMap((b) => b.slots).flatMap(({ entry }) => {
      const sets = doneWork(entry.sets).map((s) => setText(entry, s));
      if (!sets.length) return [];
      const note = clean(entry.note);
      const fresh = note && notes.get(entry.exerciseId) !== note;
      if (note) notes.set(entry.exerciseId, note);
      return [`- ${clean(entry.exerciseName)}: ${sets.join(', ')}`, ...(fresh ? [`  Notiz: ${note}`] : [])];
    });
    return ['', `### ${head}`, ...exercises];
  });
  return [
    `${counted(shown.length, 'Training', 'Trainings')}, das neueste zuerst. `
      + (left ? `${counted(left, 'älteres Training fehlt', 'ältere Trainings fehlen')} hier. ` : '')
      + 'Eine unveränderte Notiz steht nur beim neuesten Training.',
    ...(shown.some((s) => s.minutes) ? [SHORTENED] : []),
    ...lines,
  ];
}

const SHORTENED = 'Ein gekürztes Training war wegen wenig Zeit so geplant: Fehlende Übungen und Sätze sind '
  + 'keine Schwäche.';

// A set as „20 kg × 8 @1“.
const setText = (entry, s) =>
  `${formatSet(entry, { ...s, rir: null })}${s.rir === null || s.rir === undefined ? '' : ` @${s.rir}`}`;
const doneWork = (sets) => sets.filter((s) => s.type === 'work' && s.done);

/**
 * @param {{ plan: Plan | null, sessions: Session[], muscles?: Muscles }} data
 * @param {Date | number | string} now
 * @returns {string}
 */
export function aiReport({ plan, sessions, muscles = {} }, now) {
  const nowMs = new Date(now).getTime();
  return [
    TASK,
    '',
    `Stand: ${date(nowMs)}`,
    '',
    '## So sind die Daten zu lesen',
    ...READING.map((line) => `- ${line}`),
    '',
    '## Übersicht je Übung (gesamte Zeit)',
    ...overview(sessions, muscles),
    '',
    '## Arbeitssätze pro Woche je Muskel',
    ...volume(sessions, muscles, nowMs),
    '',
    '## Trainings',
    ...trainings(sessions, nowMs),
    '',
    '## Aktueller Plan',
    ...(plan ? ['```json', planToJson(plan), '```'] : ['Es ist kein Plan geladen.']),
    '',
    '## Format des Plans',
    ...FORMAT.map((line) => `- ${line}`),
    '',
  ].filter((line) => line !== false).join('\n');
}

// ---------- The summary of one training ----------

const EARLIER = 4; // earlier times per exercise

const SUMMARY_TASK = `Du bist ein erfahrener Krafttrainer und fasst mir mein Training zusammen. Antworte auf Deutsch, sprich mich mit „du“ an, sachlich, ohne Floskeln und ohne Emojis. Gib genau drei Punkte zurück, jeder ein bis zwei kurze Sätze mit höchstens 30 Wörtern und konkreten Zahlen aus den Daten:
- strong: was am besten lief, vor allem neue Bestleistungen und Fortschritte gegenüber dem letzten Mal.
- watch: was Aufmerksamkeit braucht, zum Beispiel eine Übung, die seit mehreren Trainings nicht vorankommt, ein Rückgang oder ausgelassene Sätze. Gibt es nichts, sag das ehrlich und erfinde nichts.
- next: das Wichtigste für das nächste Mal. Nenne Gewichte und Wiederholungen dafür nur so, wie sie unter „Vorschlag für das nächste Mal“ stehen. Rate dort zu keiner Änderung am Plan, die nicht in change steht.
- change: höchstens eine Änderung am Trainingsplan, die zu next gehört. kind ist sets (Arbeitssätze), rest (Pause) oder range (Wiederholungsbereich), sonst none. exercise ist die Nummer der Übung. value ist immer der neue Wert: bei sets die neue Anzahl, genau 1 mehr oder weniger als im Plan; bei rest die neue Pause in Sekunden, höchstens 60 mehr oder weniger; bei range die neue Untergrenze, mit to als neuer Obergrenze, beide höchstens 5 Wiederholungen oder 15 Sekunden anders als jetzt. Nur für Übungen, bei denen eine Zeile „Plan“ steht; steht nirgends eine, immer none. Nur wenn mehrere Trainings klar dafür sprechen, zum Beispiel wenn eine Übung seit drei Trainings nicht vorankommt oder die Wiederholungen von Satz zu Satz stark einbrechen. Meistens ist keine Änderung nötig: dann kind none. Gewichte gehören nicht hierher, die passt die App selbst an. Wenn es eine Änderung gibt, beschreibt next genau sie, mit denselben Zahlen.
Nutze nur, was in den Daten steht. Als neue Bestleistung zählen nur Übungen, in deren Überschrift „neue Bestleistung“ steht. Schreib „alle Übungen“ nur, wenn es für jede einzelne stimmt. Keine Vermutungen über Schlaf, Ernährung, Gesundheit oder Technik. Schreib jeden Punkt über etwas anderes und die Namen der Übungen unverändert.`;

// Calendar days from one training to a later one.
function daysBefore(earlier, later) {
  const day = (iso) => new Date(iso).setHours(0, 0, 0, 0);
  const days = Math.round((day(later) - day(earlier)) / DAY);
  return days <= 0 ? 'am selben Tag' : `vor ${counted(days, 'Tag', 'Tagen')}`;
}

// What a change of the plan would start from.
function planText({ exercise, slot }) {
  const sets = plannedCount(exercise, slot.setCount);
  const unit = exercise.metric === 'seconds' ? 's' : 'Wdh';
  return `Plan: ${counted(sets, 'Arbeitssatz', 'Arbeitssätze')}, ${exercise.range[0]}–${exercise.range[1]} ${unit}, `
    + `Pause ${exercise.restSeconds} s`;
}

/**
 * What is sent for the summary of one training. Records, stagnation and suggestions are those the app shows,
 * worked out with the body weight; the text holds neither it nor any figure that contains it (loads, volume,
 * 1RM), and no notes, dates or ids.
 * @param {{ plan: Plan | null, sessions: Session[] }} data
 * @param {string} sessionId
 * @returns {string}
 */
export function summaryPrompt({ plan, sessions }, sessionId) {
  const sorted = oldestFirst(sessions);
  const index = sorted.findIndex((s) => s.id === sessionId);
  const session = sorted[index];
  // Later trainings must not count.
  const upTo = sorted.slice(0, index + 1);
  const summary = sessionSummary(sessions, sessionId); // the records on the screen
  const bodyweight = lastBodyweight(upTo); // as the next workout would take it
  const stats = exerciseStats(upTo);
  const earlier = upTo.slice(0, -1).reverse(); // newest first

  // Numbered, so that an advised change can say which one it means.
  const lines = exerciseIds(session).flatMap((id, i) => {
    const slots = session.blocks.flatMap((b) => b.slots).filter((s) => s.entry.exerciseId === id);
    const { entry } = slots[0];
    const name = `${i + 1}. ${clean(entry.exerciseName)}`;
    const work = slots.flatMap((s) => s.entry.sets).filter((s) => s.type === 'work');
    const done = doneWork(work);
    const place = changeable(plan, upTo, id);
    if (!done.length) return ['', `### ${name}: ausgelassen, kein Satz erledigt`, place && planText(place)];
    const result = summary?.exercises.find((e) => e.id === id);
    const head = [
      name,
      `${done.length} von ${counted(work.length, 'Satz', 'Sätzen')} erledigt`,
      result?.records.length > 0 && 'neue Bestleistung',
      stats.find((e) => e.id === id)?.stagnating && 'stagniert',
      result?.first && 'zum ersten Mal',
    ].filter(Boolean).join(' · ');
    const before = earlier.flatMap((s) => {
      const sets = entriesOf(s).filter((e) => e.exerciseId === id && e.metric === entry.metric)
        .flatMap((e) => doneWork(e.sets).map((set) => setText(e, set)));
      return sets.length ? [`- ${daysBefore(s.startedAt, session.startedAt)}: ${sets.join(', ')}`] : [];
    }).slice(0, EARLIER);
    const exercise = plan?.exercises.find((e) => e.id === id);
    // As many sets as the next workout will have: it takes them from the plan, not from this training.
    const planned = placeOf(plan, session.routineId, id);
    const setCount = planned ? planned.slot.setCount : slots[0].setCount;
    const next = exercise && exercise.metric === entry.metric && exercise.loadType === entry.loadType
      ? suggestSets(exercise, getHistory(upTo, id), { setCount, bodyweight, now: session.startedAt })
      : null;
    if (isCardio(entry)) {
      return ['', `### ${head}`, 'Gehen: ohne Steigerung und ohne Vorschlag',
        `Dieses Mal: ${done.map((s) => setText(entry, s)).join(', ')}`, ...before];
    }
    return [
      '',
      `### ${head}`,
      place && planText(place),
      `Ziel: ${entry.range[0]}–${entry.range[1]} ${entry.metric === 'seconds' ? 'Sekunden' : 'Wiederholungen'}`,
      `Dieses Mal: ${done.map((s) => setText(entry, s)).join(', ')}`,
      ...before,
      next && `Vorschlag für das nächste Mal: ${next.map((s) => formatSet(entry, { ...s, rir: null })).join(', ')}`,
    ];
  });
  return [
    SUMMARY_TASK,
    '',
    '## So sind die Daten zu lesen',
    ...READING.slice(0, 4).map((line) => `- ${line}`),
    '',
    `## Training: ${clean(session.routineName)}`,
    session.minutes && `Absichtlich auf ${session.minutes} Minuten gekürzt: Fehlende Übungen und Sätze sind keine Schwäche.`,
    ...lines,
    '',
  ].filter((line) => typeof line === 'string').join('\n');
}
