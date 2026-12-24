// Evaluation: all exercises at a glance, and one exercise in detail.
import { formatNumber, formatSet, formatWeight } from '../logic.js';
import { exerciseStats, overview, progressSinceStart } from '../stats.js';
import { lineChart, sparkline } from './chart.js';
import { h } from './dom.js';

export const METRIC_NAMES = {
  e1rm: 'Maximalkraft', weight: 'Gewicht', volume: 'Volumen', reps: 'Wiederholungen', seconds: 'Längster Satz', total: 'Gesamtzeit',
};
const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const date = (iso) => dateFormat.format(new Date(iso));
const grouped = (n) => Math.round(n).toLocaleString('de-DE');
export const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${formatNumber(Math.abs(n))}`;

export function formatValue(metric, value, loadType) {
  if (metric === 'e1rm') return `${formatNumber(Math.round(value * 10) / 10)} kg`;
  if (metric === 'weight') return formatWeight(loadType, Math.abs(value));
  if (metric === 'volume') return `${grouped(value)} kg`;
  if (metric === 'reps') return `${value} Wdh`;
  return `${formatNumber(value)} s`;
}

function explain(metric, loadType) {
  const withBody = loadType === 'external' ? '' : ' Dein Körpergewicht vom jeweiligen Tag ist eingerechnet.';
  return {
    e1rm: `Geschätztes Gewicht, das du einmal schaffen würdest, berechnet aus Gewicht und Wiederholungen.${withBody}`,
    weight: { external: 'Höchstes Gewicht im Training.', bodyweight: 'Höchstes Zusatzgewicht im Training.', assisted: 'Geringste Unterstützung im Training.' }[loadType],
    volume: `Gewicht × Wiederholungen aller Arbeitssätze.${withBody}`,
    reps: 'Meiste Wiederholungen in einem Satz.',
    seconds: 'Längster Satz im Training.',
    total: 'Zeit aller Arbeitssätze zusammen.',
  }[metric];
}

function daysAgo(iso) {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(new Date(iso))) / 86400000);
  if (days <= 0) return 'heute';
  if (days === 1) return 'gestern';
  if (days < 14) return `vor ${days} Tagen`;
  return days < 60 ? `vor ${Math.floor(days / 7)} Wochen` : `am ${date(iso)}`;
}

function period(days) {
  if (days < 14) return days === 1 ? 'einem Tag' : `${days} Tagen`;
  return days < 60 ? `${Math.round(days / 7)} Wochen` : `${Math.round(days / 30.4)} Monaten`;
}

function trendText({ points, metrics, trend, stagnating }) {
  if (points.length < 2) return 'Neu';
  if (metrics[0] === 'reps') return 'Körpergewicht fehlt';
  if (stagnating) return '→ Stagniert';
  if (!trend || trend.direction === 0) return '→ gleich';
  return `${trend.direction > 0 ? '↗' : '↘'} ${signed(trend.percent)} %`;
}

function renderOverview(app, stats) {
  const { sessions, ui } = app.state;
  const totals = overview(sessions, stats, Date.now());
  const tile = (value, label) => h('div', { class: 'tile' }, h('strong', null, value), h('span', null, label));
  return [
    h('h1', { 'data-key': 'title' }, 'Auswertung'),
    h('section', { class: 'card tiles', 'data-key': 'totals' },
      tile(totals.sessions, totals.sessions === 1 ? 'Training' : 'Trainings'),
      tile(totals.recent, 'in 4 Wochen'),
      tile(totals.records, totals.records === 1 ? 'Bestleistung zuletzt' : 'Bestleistungen zuletzt')),
    h('ul', { class: 'sessions', 'data-key': 'list' }, stats.map((exercise) => {
      const { points, metrics, id } = exercise;
      const last = points.at(-1);
      return h('li', { 'data-key': id },
        h('button', {
          type: 'button', class: 'card session stat',
          onclick: () => { Object.assign(ui, { statsId: id, statsMetric: null, statsPoint: null }); app.render({ top: true }); },
        },
        h('span', { class: 'stat-text' },
          h('strong', null, exercise.name),
          h('span', { class: 'muted' }, formatSet(exercise, { ...last.best, rir: null })),
          h('small', null, daysAgo(last.startedAt))),
        h('span', { class: 'stat-trend' },
          h('span', null, trendText(exercise)),
          points.length > 1 && metrics[0] !== 'reps' && sparkline(points.slice(-8).map((p) => p.values[metrics[0]])))));
    })),
  ];
}

function renderExercise(app, exercise) {
  const { ui } = app.state;
  const { points, metrics, loadType, records } = exercise;
  const metric = metrics.includes(ui.statsMetric) ? ui.statsMetric : metrics[0];
  const value = (p, m = metric) => formatValue(m, p.values[m], loadType);
  const shown = points.find((p) => p.sessionId === ui.statsPoint) || points.at(-1);
  const progress = progressSinceStart(exercise);
  const changes = progress && [
    progress.weight !== null && Math.abs(progress.weight) > 1e-6 && (loadType === 'assisted'
      ? `${formatNumber(Math.abs(progress.weight))} kg ${progress.weight > 0 ? 'weniger' : 'mehr'} Unterstützung`
      : `${signed(progress.weight)} kg`),
    progress.percent !== null && `${signed(progress.percent)} % ${METRIC_NAMES[metrics[0]]}`,
  ].filter(Boolean);
  const unknownBody = loadType !== 'external' && exercise.metric === 'reps' && !metrics.includes('e1rm');
  return [
    h('button', {
      type: 'button', class: 'btn quiet back', 'data-key': 'back',
      onclick: () => { ui.statsId = null; app.render({ top: true }); },
    }, '‹ Auswertung'),
    h('h1', { 'data-key': 'title' }, exercise.name),
    h('p', { class: 'muted', 'data-key': 'meta' }, `${points.length === 1 ? '1 Training' : `${points.length} Trainings`} · zuletzt ${daysAgo(points.at(-1).startedAt)}`),
    unknownBody && h('p', { class: 'card', 'data-key': 'hint' }, 'Trag beim Training oder im Verlauf dein Körpergewicht ein, dann siehst du hier auch Maximalkraft und Volumen.'),
    h('section', { class: 'card', 'data-key': 'chart' },
      h('div', { class: 'metrics', role: 'group', 'aria-label': 'Kurve wählen', 'data-key': 'metrics' }, metrics.map((m) => h('button', {
        type: 'button', class: 'btn choice', 'data-key': m, 'aria-pressed': String(m === metric),
        onclick: () => { ui.statsMetric = m; app.render(); },
      }, METRIC_NAMES[m]))),
      h('p', { class: 'readout', 'data-key': 'readout', 'aria-live': 'polite' },
        h('strong', null, value(shown)), h('span', { class: 'muted' }, date(shown.startedAt))),
      lineChart({
        points: points.map((p) => ({ id: p.sessionId, time: Date.parse(p.startedAt), value: p.values[metric] })),
        selected: shown.sessionId,
        label: `${METRIC_NAMES[metric]} von ${date(points[0].startedAt)} bis ${date(points.at(-1).startedAt)}. Alle Werte stehen unten in der Liste.`,
        format: (n) => (Math.abs(n) >= 1000 ? grouped(n) : formatNumber(n).replace('-', '−')),
        onPick: (id) => { ui.statsPoint = id; app.render(); },
      }),
      h('small', { 'data-key': 'explain' }, points.length === 1 ? 'Ab dem zweiten Training entsteht hier eine Kurve.' : explain(metric, loadType))),
    h('section', { class: 'card', 'data-key': 'records' },
      h('h2', null, 'Bestleistungen'),
      h('dl', null, metrics.map((m) => h('div', null,
        h('dt', null, METRIC_NAMES[m]),
        h('dd', null, h('strong', null, formatValue(m, records[m].value, loadType)), h('small', null, date(records[m].startedAt)))))),
      changes?.length > 0 && h('p', { class: 'since' }, `Seit Beginn: ${changes.join(' · ')}${progress.days > 0 ? ` in ${period(progress.days)}` : ''}`)),
    h('h2', { 'data-key': 'all' }, 'Alle Trainings'),
    h('ul', { class: 'sessions', 'data-key': 'list' }, [...points].reverse().map((p) => h('li', { 'data-key': p.sessionId },
      h('button', {
        type: 'button', class: 'card session',
        onclick: () => { app.state.tab = 'history'; ui.historyId = p.sessionId; ui.editing = null; app.render({ top: true }); },
      },
      h('span', { class: 'stat-head' }, h('strong', null, date(p.startedAt)), p.records.length > 0 && h('span', { class: 'record' }, '★ Bestleistung')),
      p.sets.map((set) => h('span', null, formatSet(p, set))),
      h('small', null, metrics.map((m) => `${METRIC_NAMES[m]} ${value(p, m)}`).join(' · ')),
      p.bodyweight?.value && h('small', null, `Körpergewicht ${formatNumber(p.bodyweight.value)} kg${p.bodyweight.own ? '' : ' (übernommen, nicht eingetragen)'}`))))),
  ];
}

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
