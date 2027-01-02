// Evaluation: all exercises at a glance, and one exercise in detail.
import { muscleWikiUrl, videoUrl } from '../links.js';
import { formatNumber, formatSet } from '../logic.js';
import { AREAS, MUSCLES, level, muscleInfo, musclesOf, roleLevels, weeklySets } from '../muscles.js';
import { isCardio } from '../sessions.js';
import { exerciseStats, overview, progressSinceStart } from '../stats.js';
import { lineChart, radarChart, sparkline } from './chart.js';
import { h, longList, svg } from './dom.js';
import { bodyFigure, roleFigure } from './figure.js';
import { unfoldBars } from './motion.js';
import {
  METRIC_NAMES, backBar, chevron, figures, formatDate, formatValue, grouped, segmented, signed, tile, unbroken,
} from './parts.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Stats} Stats */

function explain(metric, loadType, share) {
  const body = share < 1
    ? ` Eingerechnet sind ${Math.round(share * 100)} % deines Körpergewichts vom jeweiligen Tag, denn so viel bewegst du bei dieser Übung ungefähr.`
    : ' Dein Körpergewicht vom jeweiligen Tag ist eingerechnet.';
  const withBody = loadType === 'external' ? '' : body;
  return {
    e1rm: `Geschätztes Gewicht, das du einmal schaffen würdest, berechnet aus Gewicht und Wiederholungen.${withBody}`,
    weight: { external: 'Höchstes Gewicht im Training.', bodyweight: 'Höchstes Zusatzgewicht im Training.', assisted: 'Geringste Unterstützung im Training.' }[loadType],
    volume: `Gewicht × Wiederholungen aller Arbeitssätze.${withBody}`,
    reps: 'Meiste Wiederholungen in einem Satz.',
    seconds: 'Längster Satz im Training.',
    total: 'Zeit aller Arbeitssätze zusammen.',
    minutes: 'Gehzeit je Training.',
    level: 'Höchste Geschwindigkeitsstufe im Training.',
  }[metric];
}

function daysAgo(iso) {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(new Date(iso))) / 86400000);
  if (days <= 0) return 'heute';
  if (days === 1) return 'gestern';
  if (days < 14) return `vor ${days} Tagen`;
  return days < 60 ? `vor ${Math.floor(days / 7)} Wochen` : `am ${formatDate(iso)}`;
}

function period(days) {
  if (days < 14) return days === 1 ? 'einem Tag' : `${days} Tagen`;
  return days < 60 ? `${Math.round(days / 7)} Wochen` : `${Math.round(days / 30.4)} Monaten`;
}

function trendText({ points, metric, metrics, trend, stagnating }) {
  if (points.length < 2) return 'Neu';
  if (isCardio({ metric })) return ''; // longer or faster is not better
  if (metrics[0] === 'reps') return 'Körpergewicht fehlt';
  if (stagnating) return '→ Stagniert';
  if (!trend || trend.direction === 0) return '→ gleich';
  return `${trend.direction > 0 ? '↗' : '↘'} ${signed(trend.percent)} %`;
}

function openExercise(app, id) {
  app.nav.open({ statsId: id });
}

const PERIODS = [
  { days: 28, label: '4 Wochen' },
  { days: 91, label: '3 Monate' },
  { days: null, label: 'Gesamt' },
];
const perWeek = (n) => formatNumber(Math.round(n * 10) / 10);

// An SVG because the Content Security Policy forbids style attributes. The second rect squares the left end.
const bar = (share) => svg('svg', { class: 'bar', height: 8, 'aria-hidden': 'true' },
  svg('rect', { width: `${share * 100}%`, height: 8, rx: 4 }),
  svg('rect', { width: 4, height: 8 }));

function muscleSentence(name, perWeekSets, { last, exercises }) {
  const when = last ? `, zuletzt ${daysAgo(last)}` : '';
  if (!exercises.length) return `${name}: in diesem Zeitraum nicht trainiert${when}.`;
  const amount = perWeek(perWeekSets);
  return `${name}: ${amount} ${amount === '1' ? 'Satz' : 'Sätze'} pro Woche${when}. Durch ${exercises.map((e) => e.name).join(', ')}.`;
}

// The colours of the figure, and the sets per week of the most trained muscle, to which they are relative.
function scale(max) {
  const amount = perWeek(max);
  return h('div', { class: 'scale', 'data-key': 'scale' },
    h('span', null, h('i', { class: 'l0' }), '0'),
    h('span', null,
      h('span', { class: 'ramp', 'aria-hidden': 'true' }, [1, 2, 3, 4].map((i) => h('i', { class: `l${i}` }))),
      `bis ${amount} ${amount === '1' ? 'Satz' : 'Sätze'} pro Woche`));
}

function muscleCard(app, stats) {
  const { sessions, muscles, ui } = app.state;
  const now = Date.now();
  const { current, previous, unknown } = weeklySets(sessions, muscles, now, ui.musclePeriod);
  const { label } = PERIODS.find((p) => p.days === ui.musclePeriod);
  const values = AREAS.map((area) => current.areas[area]);
  const before = previous && AREAS.map((area) => previous.areas[area]);
  const listed = (list) => AREAS.map((area, i) => `${area} ${perWeek(list[i])}`).join(', ');
  const bars = MUSCLES.map((name) => [name, current.muscles[name]]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const untrained = MUSCLES.filter((name) => !current.muscles[name]);
  const max = bars[0]?.[1] ?? 0;
  const pick = (name) => { ui.muscle = ui.muscle === name ? null : name; app.render(); };
  const chip = (key, text, onclick, props) => h('button', { type: 'button', class: 'btn', 'data-key': key, onclick, ...props }, text);
  return h('section', { class: 'card', 'data-key': 'muscles' },
    h('h2', { 'data-key': 'title' }, 'Muskelgruppen'),
    segmented('Zeitraum wählen', PERIODS.map((p) => [p.days, p.label]), ui.musclePeriod,
      (days) => { ui.musclePeriod = days; app.render(); }, { 'data-key': 'periods' }),
    bodyFigure({
      id: 'stats',
      levels: Object.fromEntries(MUSCLES.map((name) => [name, level(current.muscles[name], max)])),
      selected: ui.muscle,
      label: `Körperfigur, Sätze pro Woche je Muskel, ${label}: ${bars.map(([name, v]) => `${name} ${perWeek(v)}`).join(', ') || 'nichts trainiert'}.`,
      onPick: pick,
    }),
    h('p', { class: 'selection', 'data-key': 'selection', 'aria-live': 'polite' },
      ui.muscle && unbroken(muscleSentence(ui.muscle, current.muscles[ui.muscle], muscleInfo(sessions, muscles, now, ui.musclePeriod, ui.muscle)))),
    bars.length > 0 && scale(max),
    bars.length > 0 && untrained.length > 0 && h('div', { class: 'chips', 'data-key': 'untrained' },
      h('span', { class: 'muted' }, 'Nicht trainiert:'),
      untrained.map((name) => chip(name, name, () => pick(name), { 'aria-pressed': String(name === ui.muscle) }))),
    bars.length ? [
      radarChart({
        axes: AREAS, values, previous: before, format: perWeek,
        label: `Arbeitssätze pro Woche, ${label}: ${listed(values)}.${before ? ` Davor: ${listed(before)}.` : ''}`,
      }),
      before && h('div', { class: 'legend', 'data-key': 'legend' },
        h('span', null, h('i'), `letzte ${label}`), h('span', null, h('i', { class: 'previous' }), `${label} davor`)),
      h('p', { class: 'muted explain', 'data-key': 'explain' }, 'Arbeitssätze pro Woche. Mittrainierte Muskeln zählen als halber Satz.'),
      h('details', {
        'data-key': 'details',
        open: ui.muscleDetails,
        ontoggle: (e) => {
          // Unfolded by hand: a new screen with the section open draws its bars with the other charts.
          if (e.currentTarget.open && !ui.muscleDetails) unfoldBars(e.currentTarget);
          ui.muscleDetails = e.currentTarget.open;
        },
      },
        h('summary', null, 'Im Detail'),
        h('ul', null, bars.map(([name, v]) => h('li', { 'data-key': name },
          h('button', { type: 'button', class: 'muscle-bar', 'aria-pressed': String(name === ui.muscle), onclick: () => pick(name) },
            h('span', null, name), bar(v / max), h('strong', null, perWeek(v))))))),
    ] : h('p', { class: 'muted explain', 'data-key': 'none' },
      unknown.length ? 'Für diese Trainings ist keine Muskelgruppe bekannt.' : 'In diesem Zeitraum hast du nicht trainiert.'),
    unknown.length > 0 && h('div', { class: 'chips', 'data-key': 'unknown' },
      h('span', { class: 'muted' }, 'Nicht erkannt:'),
      unknown.filter((u) => stats.some((e) => e.id === u.id)).map((u) => chip(u.id, u.name, () => openExercise(app, u.id)))));
}

function muscleText(found) {
  if (!found) return 'Nicht erkannt';
  const { primary, secondary } = found;
  return [primary.join(', '), secondary.length && `mit: ${secondary.join(', ')}`].filter(Boolean).join(' · ') || 'Keine Muskeln';
}

const ROLES = [
  { key: null, short: '–', label: 'aus' },
  { key: 'primary', short: 'Haupt', label: 'Hauptmuskel' },
  { key: 'secondary', short: 'mit', label: 'mittrainiert' },
];

function exerciseMuscles(app, { id, name }) {
  const { muscles, ui } = app.state;
  const found = musclesOf(id, name, muscles);
  const roleOf = (muscle) => ROLES.find((r) => r.key && found?.[r.key].includes(muscle)) ?? ROLES[0];
  const cycle = (muscle) => {
    const next = ROLES[(ROLES.indexOf(roleOf(muscle)) + 1) % ROLES.length].key;
    const list = (key) => MUSCLES.filter((m) => (m === muscle ? next === key : found?.[key].includes(m)));
    app.saveMuscles(id, { primary: list('primary'), secondary: list('secondary') });
  };
  return h('section', { class: 'card', 'data-key': 'muscles' },
    h('h2', { 'data-key': 'title' }, 'Muskeln'),
    h('p', { 'data-key': 'text', 'aria-live': 'polite' }, muscleText(found)),
    roleFigure('exercise', roleLevels([{ id, name }], muscles)),
    h('button', {
      type: 'button', class: 'btn wide', 'data-key': 'edit', 'aria-expanded': String(ui.muscleEdit),
      onclick: () => { ui.muscleEdit = !ui.muscleEdit; app.render(); },
    }, ui.muscleEdit ? 'Fertig' : 'Ändern'),
    ui.muscleEdit && [
      h('p', { class: 'muted explain', 'data-key': 'help' }, 'Antippen wechselt: aus, Hauptmuskel, mittrainiert.'),
      h('div', { class: 'muscle-choice', 'data-key': 'choice' }, MUSCLES.map((muscle) => {
        const role = roleOf(muscle);
        return h('button', {
          type: 'button', class: `btn ${role.key ?? 'off'}`, 'data-key': muscle, 'aria-label': `${muscle}: ${role.label}`,
          onclick: () => cycle(muscle),
        }, h('span', null, muscle), h('small', null, role.short));
      })),
      h('button', {
        type: 'button', class: 'btn choice wide', 'data-key': 'auto', 'aria-pressed': String(!Object.hasOwn(muscles, id)),
        onclick: () => app.saveMuscles(id, null),
      }, 'Automatisch'),
    ]);
}

function renderOverview(app, stats) {
  const { sessions } = app.state;
  const totals = overview(sessions, stats, Date.now());
  return [
    h('h1', { 'data-key': 'title' }, 'Auswertung'),
    h('section', { class: 'card tiles', 'data-key': 'totals' },
      tile(totals.sessions, totals.sessions === 1 ? 'Training' : 'Trainings'),
      tile(totals.recent, 'in 4 Wochen'),
      tile(totals.records, totals.records === 1 ? 'Bestleistung zuletzt' : 'Bestleistungen zuletzt')),
    partChoice(app),
    app.state.ui.statsPart === 'muscles' ? muscleCard(app, stats) : exerciseList(app, stats),
  ];
}

const PARTS = [['exercises', 'Übungen'], ['muscles', 'Muskeln']];

function partChoice(app) {
  const { ui } = app.state;
  // Charts that appear with it draw themselves as on a change of screen.
  return segmented('Ansicht wählen', PARTS, ui.statsPart, (part) => {
    if (part === ui.statsPart) return;
    ui.statsPart = part;
    app.render({ move: 'tab' });
  }, { class: 'halves', 'data-key': 'part' });
}

function exerciseList(app, stats) {
  return h('ul', { class: 'rows', 'data-key': 'list' }, stats.map((exercise) => {
    const { points, metrics, id } = exercise;
    const last = points.at(-1);
    return h('li', { 'data-key': id },
      h('button', {
        type: 'button', class: 'nav-row stat',
        onclick: () => openExercise(app, id),
      },
      h('span', { class: 'stat-text' },
        h('strong', null, exercise.name),
        h('span', { class: 'muted' }, unbroken(formatSet(exercise, { ...last.best, rir: null }))),
        h('small', null, unbroken(daysAgo(last.startedAt)))),
      h('span', { class: 'stat-trend' },
        h('span', null, unbroken(trendText(exercise))),
        points.length > 1 && metrics[0] !== 'reps' && sparkline(points.slice(-8).map((p) => p.values[metrics[0]]))),
      chevron()));
  }));
}

// Real links, so that the browser opens them; noreferrer keeps the app's address private.
function howTo(name) {
  const link = (href, text) => h('a', { class: 'btn', href, target: '_blank', rel: 'noopener noreferrer' }, text);
  return h('div', { class: 'how-to', 'data-key': 'how-to' },
    h('div', { class: 'row' }, link(videoUrl(name), 'Video suchen'), link(muscleWikiUrl(name), 'MuscleWiki')),
    h('p', { class: 'muted explain' }, 'Öffnet im Browser, braucht Internet.'));
}

// No tap on the page changes this list, so it only depends on the statistics.
function trainingList(app, exercise) {
  const { points, metrics, loadType } = exercise;
  const value = (p, m) => formatValue(m, p.values[m], loadType);
  const row = (p) => h('li', { 'data-key': p.sessionId },
    h('button', {
      type: 'button', class: 'nav-row',
      onclick: () => app.nav.open({ tab: 'history', historyId: p.sessionId }),
    },
    h('span', { class: 'stat-text' },
      h('span', { class: 'stat-head' }, h('strong', null, formatDate(p.startedAt)), p.records.length > 0 && h('span', { class: 'record' }, '★ Bestleistung')),
      p.sets.map((set) => h('span', null, unbroken(formatSet(p, set)))),
      // The sets of a walk say it all.
      !isCardio(p) && h('small', null, unbroken(metrics.map((m) => `${METRIC_NAMES[m]} ${value(p, m)}`).join(' · '))),
      p.bodyweight?.value && h('small', null, unbroken(`Körpergewicht ${formatNumber(p.bodyweight.value)} kg${p.bodyweight.own ? '' : ' (übernommen, nicht eingetragen)'}`))),
    chevron()));
  return longList(exercise, { class: 'rows', 'data-key': `trainings-${exercise.id}` }, [...points].reverse(), row);
}

function curveCard(app, exercise, curves, known) {
  const { ui } = app.state;
  const metric = curves.includes(ui.statsMetric) ? ui.statsMetric : curves[0];
  const points = known(metric);
  const shown = points.find((p) => p.sessionId === ui.statsPoint) || points.at(-1);
  return h('section', { class: 'card', 'data-key': 'chart' },
    segmented('Kurve wählen', curves.map((m) => [m, METRIC_NAMES[m]]), metric,
      (m) => { ui.statsMetric = m; app.render(); }, { 'data-key': 'metrics' }),
    h('p', { class: 'readout', 'data-key': 'readout', 'aria-live': 'polite' },
      h('strong', null, figures(formatValue(metric, shown.values[metric], exercise.loadType))), h('span', { class: 'muted' }, formatDate(shown.startedAt))),
    lineChart({
      points: points.map((p) => ({ id: p.sessionId, time: Date.parse(p.startedAt), value: p.values[metric] })),
      selected: shown.sessionId,
      label: `${METRIC_NAMES[metric]} von ${formatDate(points[0].startedAt)} bis ${formatDate(points.at(-1).startedAt)}. Alle Werte stehen unten in der Liste.`,
      format: (n) => (Math.abs(n) >= 1000 ? grouped(n) : formatNumber(n).replace('-', '−')),
      onPick: (id) => { ui.statsPoint = id; app.render(); },
    }),
    h('small', { 'data-key': 'explain' }, explain(metric, exercise.loadType, exercise.bodyweightShare)));
}

/** @param {App} app @param {Stats} exercise */
function renderExercise(app, exercise) {
  const { ui } = app.state;
  const { points, metrics, loadType, records } = exercise;
  // A curve takes two values; a metric can have fewer than there are trainings.
  const known = (m) => points.filter((p) => p.values[m] !== null);
  const curves = metrics.filter((m) => known(m).length > 1);
  const progress = progressSinceStart(exercise);
  const changes = progress && [
    progress.weight !== null && Math.abs(progress.weight) > 1e-6 && (loadType === 'assisted'
      ? `${formatNumber(Math.abs(progress.weight))} kg ${progress.weight > 0 ? 'weniger' : 'mehr'} Unterstützung`
      : `${signed(progress.weight)} kg`),
    progress.percent !== null && `${signed(progress.percent)} % ${METRIC_NAMES[metrics[0]]}`,
  ].filter(Boolean);
  const unknownBody = loadType !== 'external' && exercise.metric === 'reps' && !metrics.includes('e1rm');
  return [
    backBar(app, 'Auswertung', exercise.name),
    h('h1', { 'data-key': 'title' }, exercise.name),
    h('p', { class: 'muted', 'data-key': 'meta' }, unbroken(`${points.length === 1 ? '1 Training' : `${points.length} Trainings`} · zuletzt ${daysAgo(points.at(-1).startedAt)}`)),
    howTo(exercise.name),
    unknownBody && h('p', { class: 'card', 'data-key': 'hint' }, 'Trag beim Training oder im Verlauf dein Körpergewicht ein, dann siehst du hier auch Maximalkraft und Volumen.'),
    curves.length
      ? curveCard(app, exercise, curves, known)
      : h('p', { class: 'muted', 'data-key': 'first' }, 'Ab dem zweiten Training entsteht hier eine Kurve.'),
    !isCardio(exercise) && h('section', { class: 'group', 'data-key': 'records' },
      h('h2', { class: 'group-title' }, 'Bestleistungen'),
      h('dl', { class: 'rows' }, metrics.map((m) => h('div', null,
        h('dt', null, METRIC_NAMES[m]),
        h('dd', null, h('strong', null, figures(formatValue(m, records[m].value, loadType))), h('small', null, formatDate(records[m].startedAt)))))),
      changes?.length > 0 && h('p', { class: 'group-note since' }, unbroken(`Seit Beginn: ${changes.join(' · ')}${progress.days > 0 ? ` in ${period(progress.days)}` : ''}`))),
    !isCardio(exercise) && exerciseMuscles(app, exercise),
    h('h2', { class: 'group-title', 'data-key': 'all' }, 'Alle Trainings'),
    trainingList(app, exercise),
  ];
}

/** @param {App} app */
export function renderStats(app) {
  const stats = exerciseStats(app.state.sessions);
  if (!stats.length) {
    return [
      h('h1', { 'data-key': 'title' }, 'Auswertung'),
      h('p', { class: 'muted', 'data-key': 'empty' }, 'Nach deinem ersten abgeschlossenen Training siehst du hier alle Übungen und deinen Fortschritt.'),
    ];
  }
  const selected = stats.find((e) => e.id === app.state.ui.statsId);
  return selected ? renderExercise(app, selected) : renderOverview(app, stats);
}
