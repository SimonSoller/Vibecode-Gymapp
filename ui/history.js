// Finished sessions: list, detail and corrections.
import { adviceOf, applyChange } from '../advice.js';
import { countDoneSets, formatNumber, formatSet, parseBodyweight, parseDuration } from '../logic.js';
import { roleLevels } from '../muscles.js';
import { entriesOf, hasDoneWork, isCardio, perSessions } from '../sessions.js';
import { exerciseStats, sessionSummary } from '../stats.js';
import { canSummarize, summarize, summaryState } from './ai.js';
import { h, dialog, longList, toast } from './dom.js';
import { roleFigure } from './figure.js';
import { animate, glideItems, glideName, glideRows } from './motion.js';
import {
  METRIC_NAMES, backBar, chevron, fieldRow, figures, formatValue, group, rirChips, setFields, setName, signed,
  summaryPoints, tile, unbroken, shortName
} from './parts.js';

/** @typedef {import('../types.js').App} App */
/** @typedef {import('../types.js').Session} Session */

const dateFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const monthFormat = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });

/** Minutes from the start to `end`, or null without an end. */
const minutesOf = (session, end = session.endedAt) => (end
  ? Math.max(0, Math.round((Date.parse(end) - Date.parse(session.startedAt)) / 60000))
  : null);

/** How long the training took, if known, and its done sets. */
function amounts(session) {
  const { done } = countDoneSets(session);
  return [
    session.endedAt && `${minutesOf(session)} min`,
    done === 1 ? '1 Satz' : `${done} Sätze`,
  ].filter(Boolean).join(' · ');
}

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

const openExercise = (app, id) => app.nav.open({ tab: 'stats', statsId: id });

async function changePlan(app, session) {
  const before = app.state.plan;
  const after = applyChange(before, session.routineId, session.ai.change);
  if (after === before || app.state.active) return;
  const saved = app.savePlan(after); // shows it at once
  animate(document.querySelector('#main .ai-done'), [{ opacity: 0 }, { opacity: 1 }], { duration: 300, id: 'ai' });
  if (!await saved) return;
  toast('Plan geändert', {
    label: 'Rückgängig',
    // Only what this tap made: a later change of the plan stays.
    run: () => { if (app.state.plan === after && !app.state.active) app.savePlan(before); },
  });
}

// The change of the plan advised for the next time, with the button that makes it.
function advice(app, session) {
  const found = adviceOf(app.state, session);
  if (!found) return null;
  const locked = !!app.state.active;
  return h('div', { class: 'ai-change' },
    h('p', null, unbroken(found.text)),
    found.done
      ? h('p', { class: 'ai-done' }, h('span', { 'aria-hidden': 'true' }, '✓'), 'Steht so im Plan')
      : h('button', {
        type: 'button', class: 'btn', disabled: locked, 'aria-label': `Im Plan ändern: ${found.text}`,
        onclick: () => changePlan(app, session),
      }, 'Im Plan ändern'),
    locked && !found.done && h('p', { class: 'muted' }, 'Während eines Trainings kann der Plan nicht geändert werden.'));
}

// The three points of the AI, the wait for them or why there are none.
function aiCard(app, session) {
  if (!hasDoneWork(session)) return null;
  const can = canSummarize(app.state);
  const { busy, line, error } = summaryState(session.id);
  const { ai } = session;
  if (!ai && !can) return null;
  const ask = () => summarize(session);
  const button = (label, props) => h('button', { type: 'button', class: 'btn quiet', onclick: ask, ...props }, label);
  if (!ai && !busy && !error) return button('KI-Zusammenfassung erstellen', { class: 'btn quiet wide ai-ask', 'data-key': 'ai' });
  return h('section', { class: 'card ai', 'data-key': 'ai', 'aria-busy': busy && 'true' },
    h('h2', null, 'KI-Zusammenfassung'),
    (ai || busy) && summaryPoints(ai, ai && advice(app, session)),
    // One element for both, so that screen readers hear what appears in it.
    h('p', { role: 'status', class: busy ? 'muted ai-progress' : 'field-error' }, busy ? line : can && error),
    ai && h('div', { class: 'ai-foot' },
      h('span', { class: 'muted' }, `${ai.model} · KI kann sich irren`),
      can && button(busy ? 'Wird erstellt …' : 'Neu erstellen', { disabled: busy })),
    !ai && !busy && button('Erneut versuchen'));
}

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
    roleFigure('recap', roleLevels(exercises.filter((e) => !isCardio(e)), muscles)),
    records.length > 0 && [
      h('h3', null, 'Neue Bestleistungen'),
      h('ul', null, records.map((e) => h('li', null,
        unbroken(`★ ${e.name}: ${e.records.map((m) => `${METRIC_NAMES[m]} ${formatValue(m, e.values[m], e.loadType)}`).join(', ')}`)))),
    ],
    h('h3', null, 'Übungen'),
    // Every exercise of a summary has statistics to open.
    h('ul', { class: 'recap-list' }, exercises.map((e) => h('li', null,
      h('button', { type: 'button', class: 'recap-row', onclick: () => openExercise(app, e.id) },
        h('span', { class: 'stat-text' },
          h('span', { class: 'stat-head' }, h('strong', null, e.name), h('span', { class: 'record' }, changeText(e))),
          h('span', { class: 'muted' }, unbroken(formatSet(e, { ...e.best, rir: null })))),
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

// The duration of a training, set by hand: after forgetting to finish it. Only the end moves.
function durationRow(app, session, save) {
  const text = (end) => String(minutesOf(session, end) ?? '');
  return fieldRow('Dauer', 'Dauer des Trainings (Minuten)', 'Min.', {
    inputmode: 'numeric',
    placeholder: 'nicht eingetragen',
    value: text(session.endedAt),
    onfocus: (e) => { e.target._before = session.endedAt; },
    oninput: (e) => {
      const before = e.target._before;
      const minutes = parseDuration(e.target.value);
      // Anything unusable, and the duration there already was, give back the end as it was, with its seconds:
      // what was typed on the way to it („5“ while deleting „540“) does not stay.
      const keep = minutes === undefined || minutes === minutesOf(session, before);
      session.endedAt = keep ? before : new Date(Date.parse(session.startedAt) + minutes * 60000).toISOString();
      app.endMoved(session, before);
      // Or the render would put the old value over what is being typed.
      if (minutes === undefined) e.target._value = text(before);
      save();
      // After the render, which takes the attribute off.
      e.target.setAttribute('aria-invalid', String(minutes === undefined));
    },
    onblur: (e) => { e.target.value = e.target._value; e.target.removeAttribute('aria-invalid'); },
  });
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
      unbroken(`${dateFormat.format(new Date(session.startedAt))} · ${summary(session)}`),
      session.minutes && h('span', { class: 'meta-line' }, unbroken(`Gekürzt auf ${session.minutes} Min.`))),
    aiCard(app, session),
    summaryCard(app, session.id),
    h('div', { class: 'rows', 'data-key': 'bodyweight', 'data-glide': 'bodyweight' },
      fieldRow('Körpergewicht', 'Körpergewicht an diesem Tag (kg)', 'kg', {
        inputmode: 'decimal',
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
      }),
      durationRow(app, session, save)),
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
              set.type === 'work' && !isCardio(entry) && rirChips(set, save),
              h('button', {
                type: 'button', class: 'btn danger-quiet', 'data-key': 'delete',
                onclick: () => removeSet(app, session, block, slot, i),
              }, 'Satz löschen')));
        })));
    }))),
    h('div', { class: 'rows delete-rows', 'data-key': 'delete-session', 'data-glide': 'delete-session' },
      h('button', { type: 'button', class: 'danger centred', onclick: () => removeSession(app, session) }, 'Training löschen')),
  ];
}

// The trainings, newest first, with a heading before those of each month. `end` closes the month's card.
const byMonth = perSessions((sessions) => {
  const items = [];
  let month;
  for (const session of sessions) {
    const name = monthFormat.format(new Date(session.startedAt));
    if (name !== month?.month) {
      if (month) items.at(-1).end = true;
      items.push(month = { month: name, count: 0 });
    }
    month.count += 1;
    items.push({ session });
  }
  if (month) items.at(-1).end = true;
  return items;
});

function sessionRow(app, { session, end }) {
  const date = new Date(session.startedAt);
  const names = [...new Set(entriesOf(session).map((e) => e.exerciseName))];
  // Without what the name says in brackets, such as the kind of machine.
  const short = [...new Set(names.map(shortName))];
  return h('li', { class: end && 'month-end', 'data-key': session.id },
    h('button', {
      type: 'button', class: 'nav-row session',
      'aria-label': [dateFormat.format(date), session.routineName, amounts(session), ...names].join(', '),
      onclick: () => app.nav.open({ historyId: session.id }),
    },
    h('span', { class: 'stat-text' },
      h('strong', null, `${dayFormat.format(date)} · ${session.routineName}`),
      h('span', { class: 'muted two-lines' }, unbroken(`${amounts(session)} · ${short.join(', ')}`))),
    chevron()));
}

const monthRow = ({ month, count }) => h('li', { class: 'month', 'data-key': month },
  h('h2', null, month),
  h('span', { class: 'muted' }, unbroken(count === 1 ? '1 Training' : `${count} Trainings`)));

const sessionList = (app, sessions) => longList(sessions, { class: 'months', 'data-key': 'list' }, byMonth(sessions),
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
