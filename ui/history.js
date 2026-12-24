// Finished sessions: list, detail and corrections.
import { countDoneSets, formatNumber, formatSet, parseBodyweight } from '../logic.js';
import { h, dialog } from './dom.js';
import { rirChips, setFields, setName } from './workout.js';

const dateFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

function summary(session) {
  const start = new Date(session.startedAt);
  const parts = [`${timeFormat.format(start)} Uhr`];
  if (session.endedAt) parts.push(`${Math.max(0, Math.round((Date.parse(session.endedAt) - start) / 60000))} min`);
  const { done } = countDoneSets(session);
  parts.push(done === 1 ? '1 Satz' : `${done} Sätze`);
  if (session.bodyweight !== null) parts.push(`${formatNumber(session.bodyweight)} kg`);
  return parts.join(' · ');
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
  slot.entry.sets.splice(index, 1);
  if (slot.entry.sets.length === 0) block.slots.splice(block.slots.indexOf(slot), 1);
  if (block.slots.length === 0) session.blocks.splice(session.blocks.indexOf(block), 1);
  app.state.ui.editing = null;
  app.saveSession(session);
  app.render();
}

function renderDetail(app, session) {
  const { ui } = app.state;
  const save = () => { app.saveSession(session); app.render(); };
  return [
    h('button', {
      type: 'button', class: 'btn quiet back', 'data-key': 'back',
      onclick: () => { ui.historyId = null; ui.editing = null; app.render({ top: true }); },
    }, '‹ Verlauf'),
    h('h1', { 'data-key': 'title' }, session.routineName),
    h('p', { class: 'muted', 'data-key': 'meta' },
      `${dateFormat.format(new Date(session.startedAt))} · ${summary(session)}`),
    h('section', { class: 'card', 'data-key': 'bodyweight' },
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
    ...session.blocks.map((block, b) => h('article', {
      class: `card block${block.slots.length > 1 ? ' superset' : ''}`, 'data-key': `${session.id}-block-${b}`,
    },
    block.slots.map((slot, s) => {
      const { entry } = slot;
      return h('section', { class: 'exercise', 'data-key': `slot-${s}-${entry.exerciseId}` },
        h('h2', null, entry.exerciseName),
        entry.note && h('p', { class: 'muted' }, `Notiz: ${entry.note}`),
        h('ul', { class: 'sets' }, entry.sets.map((set, i) => {
          const key = `${b}.${s}.${i}`;
          const open = ui.editing === key;
          const name = setName(entry, i);
          return h('li', { class: `set${open ? ' current' : ' compact'}`, 'data-key': `set-${i}` },
            h('button', {
              type: 'button', class: 'set-summary', 'data-key': 'summary',
              'aria-expanded': String(open),
              'aria-label': `${name} ${open ? 'schließen' : 'bearbeiten'}: ${formatSet(entry, set)}`,
              onclick: () => { ui.editing = open ? null : key; app.render(); },
            },
            h('span', { class: 'badge' }, set.type === 'warmup' ? 'W' : name.replace('Satz ', '')),
            h('span', { class: 'set-text' }, h('span', null, formatSet(entry, set))),
            h('span', { class: 'edit' }, open ? 'Fertig' : 'Ändern')),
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
      type: 'button', class: 'btn danger-quiet wide', 'data-key': 'delete-session',
      onclick: () => removeSession(app, session),
    }, 'Training löschen'),
  ];
}

export function renderHistory(app) {
  const { sessions, ui } = app.state;
  const selected = sessions.find((s) => s.id === ui.historyId);
  if (selected) return renderDetail(app, selected);
  return [
    h('h1', { 'data-key': 'title' }, 'Verlauf'),
    sessions.length === 0
      ? h('p', { class: 'muted', 'data-key': 'empty' }, 'Noch keine abgeschlossenen Trainings.')
      : h('ul', { class: 'sessions', 'data-key': 'list' }, sessions.map((session) => h('li', { 'data-key': session.id },
        h('button', {
          type: 'button', class: 'card session',
          onclick: () => { ui.historyId = session.id; app.render({ top: true }); },
        },
        h('strong', null, `${dateFormat.format(new Date(session.startedAt))} · ${session.routineName}`),
        h('span', { class: 'muted' }, summary(session)))))),
  ];
}
