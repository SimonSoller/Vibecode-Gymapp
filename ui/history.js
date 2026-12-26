// Finished sessions: list, detail and corrections.
import { countDoneSets, formatNumber, formatSet, parseBodyweight } from '../logic.js';
import { roleLevels } from '../muscles.js';
import { entriesOf, perSessions } from '../sessions.js';
import { exerciseStats, sessionSummary } from '../stats.js';
import { h, dialog, longList } from './dom.js';
import { roleFigure } from './figure.js';
import { glideItems, glideName, glideRows } from './motion.js';
import { METRIC_NAMES, backBar, figures, formatValue, rirChips, setFields, setName, signed, tile } from './parts.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Session} Session */

const dateFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const monthFormat = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });

/** How long the training took, if known, and its done sets. */
function amounts(session) {
  const { done } = countDoneSets(session);
  return [
    session.endedAt && `${Math.max(0, Math.round((Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 60000))} min`,
    done === 1 ? '1 Satz' : `${done} Sätze`,
  ].filter(Boolean).join(' · ');
}

// Keeps each number with its unit on one line.
const unbroken = (text) => text.replace(/(\d) /g, '$1\u00a0');

function summary(session) {
  const bodyweight = session.bodyweight !== null && `${formatNumber(session.bodyweight)} kg`;
  return [`${timeFormat.format(new Date(session.startedAt))} Uhr`, amounts(session), bodyweight].filter(Boolean).join(' · ');
}

function changeText({ first, percent }) {
  if (first) return 'Neu';
  if (percent === null) return null;
  if (percent === 0) return '→ gleich';
  return `${percent > 0 ? '↗' : '↘'} ${signed(percent)} %`;
}

const chevron = () => h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›');
const openExercise = (app, id) => app.nav.open({ tab: 'stats', statsId: id });

function summaryCard(app, id) {
  const { sessions, muscles } = app.state;
  const result = sessionSummary(sessions, id);
  if (!result) return null;
  const { exercises, volume, percent } = result;
  const records = exercises.filter((e) => e.records.length);
  return h('section', { class: 'card summary', 'data-key': 'recap' },
    h('h2', null, 'Zusammenfassung'),
    h('div', { class: 'tiles' },
      volume !== null && tile(formatValue('volume', volume), 'Volumen'),
      percent !== null && tile(`${signed(percent)} %`, 'Volumen zum letzten Mal'),
      tile(records.length, records.length === 1 ? 'neue Bestleistung' : 'neue Bestleistungen')),
    roleFigure('recap', roleLevels(exercises, muscles)),
    records.length > 0 && [
      h('h3', null, 'Neue Bestleistungen'),
      h('ul', null, records.map((e) => h('li', null,
        `★ ${e.name}: ${e.records.map((m) => `${METRIC_NAMES[m]} ${unbroken(formatValue(m, e.values[m], e.loadType))}`).join(', ')}`))),
    ],
    h('h3', null, 'Übungen'),
    // Every exercise of a summary has statistics to open.
    h('ul', { class: 'recap-list' }, exercises.map((e) => h('li', null,
      h('button', { type: 'button', class: 'recap-row', onclick: () => openExercise(app, e.id) },
        h('span', { class: 'stat-text' },
          h('span', { class: 'stat-head' }, h('strong', null, e.name), h('span', { class: 'record' }, changeText(e))),
          h('span', { class: 'muted' }, formatSet(e, { ...e.best, rir: null }))),
        chevron())))));
}

async function removeSession(app, session) {
  const yes = await dialog({
    title: 'Training löschen?',
    text: `„${session.routineName}“ vom ${dateFormat.format(new Date(session.startedAt))} wird endgültig gelöscht.`,
    ok: 'Löschen',
    danger: true,
  });
  if (yes) await app.deleteSession(session.id);
}

async function removeSet(app, session, block, slot, index) {
  const count = session.blocks.flatMap((b) => b.slots).reduce((n, s) => n + s.entry.sets.length, 0);
  if (count === 1) {
    await removeSession(app, session);
    return;
  }
  const yes = await dialog({
    title: 'Satz löschen?',
    text: `${slot.entry.exerciseName}, ${setName(slot.entry, index)}`,
    ok: 'Löschen',
    danger: true,
  });
  if (!yes) return;
  const glide = glideItems();
  slot.entry.sets.splice(index, 1);
  if (slot.entry.sets.length === 0) block.slots.splice(block.slots.indexOf(slot), 1);
  if (block.slots.length === 0) session.blocks.splice(session.blocks.indexOf(block), 1);
  app.state.ui.editing = null;
  app.saveSession(session);
  app.render();
  glide();
}

/** @param {App} app @param {Session} session */
function renderDetail(app, session) {
  const { ui } = app.state;
  const save = () => { app.saveSession(session); app.render(); };
  const evaluated = new Set(exerciseStats(app.state.sessions).map((e) => e.id));
  const title = ({ exerciseId: id, exerciseName: name }) => h('h2', null, evaluated.has(id)
    ? h('button', { type: 'button', class: 'exercise-link', onclick: () => openExercise(app, id) },
      h('span', null, name), chevron())
    : name);
  return [
    backBar(app, 'Verlauf', session.routineName),
    h('h1', { 'data-key': 'title' }, session.routineName),
    h('p', { class: 'muted', 'data-key': 'meta' },
      `${dateFormat.format(new Date(session.startedAt))} · ${summary(session)}`),
    summaryCard(app, session.id),
    h('section', { class: 'card', 'data-key': 'bodyweight', 'data-glide': 'bodyweight' },
      h('label', { class: 'field' },
        h('span', null, 'Körpergewicht an diesem Tag (kg)'),
        h('input', {
          type: 'text',
          inputmode: 'decimal',
          autocomplete: 'off',
          placeholder: 'nicht eingetragen',
          value: session.bodyweight === null ? '' : formatNumber(session.bodyweight),
          oninput: (e) => {
            const value = parseBodyweight(e.target.value);
            e.target.setAttribute('aria-invalid', String(value === undefined));
            if (value === undefined) return;
            session.bodyweight = value;
            save();
          },
          onblur: (e) => { e.target.value = e.target._value; e.target.removeAttribute('aria-invalid'); },
        }))),
    h('p', { class: 'muted', 'data-key': 'tip', 'data-glide': 'tip' }, 'Tippe auf einen Satz, um ihn zu ändern.'),
    ...session.blocks.map((block, b) => h('article', {
      class: `card block${block.slots.length > 1 ? ' superset' : ''}`, 'data-key': `${session.id}-block-${b}`,
      'data-glide': glideName(block),
    },
    block.slots.map((slot, s) => {
      const { entry } = slot;
      return h('section', { class: 'exercise', 'data-key': `slot-${s}-${entry.exerciseId}`, 'data-glide': glideName(entry) },
        title(entry),
        entry.note && h('p', { class: 'muted' }, `Notiz: ${entry.note}`),
        h('ul', { class: 'sets' }, entry.sets.map((set, i) => {
          const key = `${b}.${s}.${i}`;
          const open = ui.editing === key;
          const name = setName(entry, i);
          return h('li', { class: `set${open ? ' current' : ' compact'}`, 'data-key': `set-${i}`, 'data-glide': glideName(set) },
            h('button', {
              type: 'button', class: 'set-summary', 'data-key': 'summary',
              'aria-expanded': String(open),
              'aria-label': `${name} ${open ? 'schließen' : 'bearbeiten'}: ${formatSet(entry, set)}`,
              onclick: () => {
                const glide = glideRows();
                ui.editing = open ? null : key;
                app.render();
                glide();
              },
            },
            h('span', { class: 'badge' }, set.type === 'warmup' ? 'W' : name.replace('Satz ', '')),
            h('span', { class: 'set-text' }, h('span', null, figures(formatSet(entry, set)))),
            open && h('span', { class: 'edit' }, 'Fertig')),
            open && setFields({
              entry, set, exercise: app.exercise(entry.exerciseId), linked: () => [], onChange: save,
            }),
            open && h('div', { class: 'set-actions', 'data-key': 'actions' },
              set.type === 'work' && rirChips(set, save),
              h('button', {
                type: 'button', class: 'btn danger-quiet', 'data-key': 'delete',
                onclick: () => removeSet(app, session, block, slot, i),
              }, 'Satz löschen')));
        })));
    }))),
    h('button', {
      type: 'button', class: 'btn danger-quiet wide', 'data-key': 'delete-session', 'data-glide': 'delete-session',
      onclick: () => removeSession(app, session),
    }, 'Training löschen'),
  ];
}

// The trainings, newest first, with a heading before those of each month.
const byMonth = perSessions((sessions) => {
  const items = [];
  let month;
  for (const session of sessions) {
    const name = monthFormat.format(new Date(session.startedAt));
    if (name !== month?.month) items.push(month = { month: name, count: 0 });
    month.count += 1;
    items.push(session);
  }
  return items;
});

function sessionRow(app, session) {
  const date = new Date(session.startedAt);
  const names = [...new Set(entriesOf(session).map((e) => e.exerciseName))];
  // Without what the name says in brackets, such as the kind of machine.
  const short = [...new Set(names.map((name) => name.replace(/\s*\([^()]*\)$/, '')))];
  return h('li', { 'data-key': session.id },
    h('button', {
      type: 'button', class: 'card session',
      'aria-label': [dateFormat.format(date), session.routineName, amounts(session), ...names].join(', '),
      onclick: () => app.nav.open({ historyId: session.id }),
    },
    h('strong', { class: 'two-lines' }, `${dayFormat.format(date)} · ${session.routineName}`),
    h('span', { class: 'muted two-lines' }, `${unbroken(amounts(session))} · ${short.join(', ')}`)));
}

const monthRow = ({ month, count }) => h('li', { class: 'month', 'data-key': month },
  h('h2', null, month),
  h('span', { class: 'muted' }, count === 1 ? '1 Training' : `${count} Trainings`));

const sessionList = (app, sessions) => longList(sessions, { class: 'sessions', 'data-key': 'list' }, byMonth(sessions),
  (item) => (item.month ? monthRow(item) : sessionRow(app, item)));

/** @param {App} app */
export function renderHistory(app) {
  const { sessions, ui } = app.state;
  const selected = sessions.find((s) => s.id === ui.historyId);
  if (selected) return renderDetail(app, selected);
  return [
    h('h1', { 'data-key': 'title' }, 'Verlauf'),
    sessions.length === 0
      ? h('p', { class: 'muted', 'data-key': 'empty' }, 'Noch keine abgeschlossenen Trainings.')
      : sessionList(app, sessions),
  ];
}
