// The text to hand to an AI for feedback: task, explanations, evaluation, recent trainings and plan. Pure.
import { formatNumber, formatSet } from './logic.js';
import { MUSCLES, musclesOf, weeklySets } from './muscles.js';
import { exerciseStats } from './stats.js';

const DAY = 86400000;
const PERIOD_DAYS = 91;
const FEW = 5; // fewer trainings than this in the period:
const FALLBACK = 10; // show this many instead

const two = (n) => String(n).padStart(2, '0');
export const aiReportFilename = (date) =>
  `training-fuer-ki-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.txt`;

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
  'Progression „classic“: Das Gewicht steigt für alle Sätze, sobald alle die Obergrenze des Bereichs erreichen.',
  'Progression „dynamic“: Jeder Satz wird einzeln bewertet und gesteigert.',
];

const FORMAT = [
  '`schemaVersion` ist 1, `name` ein Text mit 1 bis 100 Zeichen, `exercises` hat 1 bis 200, `routines` 1 bis 50 Einträge.',
  'Übung: `id` (eindeutig, 1 bis 64 Zeichen), `name`, `loadType` (external, bodyweight, assisted), `metric` '
    + '(reps, seconds), `progression` (classic, dynamic), `range` [von, bis] als ganze Zahlen von 1 bis 3600, '
    + '`restSeconds` 0 bis 3600, `startWeight` 0 bis 2000 (bei assisted die Unterstützung), wahlweise `weightStep` '
    + '(über 0 bis 500) oder `weights` (aufsteigende Liste vorhandener Gewichte), `warmup` Anzahl Aufwärmsätze 0 '
    + 'bis 5 (Gewichte berechnet die App), `sets` Anzahl Arbeitssätze 1 bis 20, `note` bis 1000 Zeichen.',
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
    const [label, format] = metricText[e.metrics[0]];
    const [first, last] = [e.points[0], e.points.at(-1)];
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
  const newest = [...sessions].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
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
      session.bodyweight !== null && `Körpergewicht ${formatNumber(session.bodyweight)} kg`,
    ].filter(Boolean).join(' · ');
    const exercises = session.blocks.flatMap((b) => b.slots).flatMap(({ entry }) => {
      const sets = entry.sets.filter((s) => s.type === 'work' && s.done)
        .map((s) => `${formatSet(entry, { ...s, rir: null })}${s.rir === null || s.rir === undefined ? '' : ` @${s.rir}`}`);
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
    ...lines,
  ];
}

/** The plan as it is imported: numbers of sets, nothing empty, one exercise or block per line. */
function planJson(plan) {
  const json = (v) => JSON.stringify(v, (key, value) => (value === null ? undefined : value));
  const exercises = plan.exercises.map((e) =>
    `    ${json({ ...e, warmup: Math.min(e.warmup.length, 5), sets: e.sets.length })}`);
  const routines = plan.routines.map((r) => {
    const blocks = r.blocks.map((b) => `      ${json(b)}`);
    return `    {"id":${json(r.id)},"name":${json(r.name)},"blocks":[\n${blocks.join(',\n')}\n    ]}`;
  });
  const text = `{\n  "schemaVersion": 1,\n  "name": ${json(plan.name)},\n  "exercises": [\n${exercises.join(',\n')}\n  ],\n`
    + `  "routines": [\n${routines.join(',\n')}\n  ]\n}`;
  // Backticks only occur inside strings, where the escape means the same.
  return text.replaceAll('`', '\\u0060');
}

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
    ...(plan ? ['```json', planJson(plan), '```'] : ['Es ist kein Plan geladen.']),
    '',
    '## Format des Plans',
    ...FORMAT.map((line) => `- ${line}`),
    '',
  ].filter((line) => line !== false).join('\n');
}
