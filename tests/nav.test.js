import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNav, knownEditor, listView, makeEntry, originOf, parentView, readEntry, sameScreen, showsList,
} from '../nav.js';

const view = (tab, historyId = null, statsId = null) => ({ tab, historyId, statsId });

// Like the browser: back() and forward() only take effect with arrive().
function setup(now) {
  const stack = [null];
  let index = 0;
  let target = null;
  const history = {
    get state() { return stack[index]; },
    replaceState(data) { stack[index] = structuredClone(data); },
    pushState(data) { stack.splice(++index, Infinity, structuredClone(data)); },
    back() { history.go(-1); },
    forward() { history.go(1); },
    go(n) { assert.equal(target, null, 'went twice'); assert.ok(n, 'would reload'); target = index + n; },
  };
  const app = { view: view('training'), scroll: 0, gone: new Set(), dialogs: 0, rendered: 0 };
  const nav = createNav({
    history,
    now,
    get: () => app.view,
    set: (next) => { app.view = next; },
    known: (v) => (app.gone.has(v.historyId) ? { ...v, historyId: null } : v),
    scroll: () => app.scroll,
    render: (scroll) => { app.rendered += 1; if (scroll !== null) app.scroll = scroll; },
    dismiss: () => app.dialogs > 0 && (app.dialogs -= 1) >= 0,
  });
  nav.start();
  const arrive = (to = target) => { index = to; target = null; nav.pop(stack[index]); };
  return { nav, app, arrive, history, size: () => stack.length, index: () => index, pending: () => target !== null };
}

test('a list view drops only the detail of its tab', () => {
  assert.deepEqual(listView(view('stats', 't', 'e')), view('stats', 't'));
  assert.deepEqual(listView(view('data', 't', 'e')), view('data', 't', 'e'));
  assert.ok(showsList(view('history', null, 'e'), 'history'));
  assert.ok(!showsList(view('history', 't'), 'history'));
  assert.ok(!showsList(null, 'history'));
});

test('missing and foreign history states are ignored', () => {
  for (const data of [null, undefined, 'x', {}, { view: view('stats') }, { app: 'workout-tracker', view: { tab: 'nope' } }]) {
    assert.equal(readEntry(data), null);
  }
  assert.deepEqual(readEntry(makeEntry(view('stats'), null, 5)), makeEntry(view('stats'), null, 5));
});

test('leaving a detail goes back once and restores the scroll position', () => {
  const { nav, app, arrive, size, index } = setup();
  nav.tab('stats');
  app.scroll = 300;
  nav.open({ statsId: 'e' });
  assert.equal(app.scroll, 0);
  nav.leave();
  nav.leave(); // double tap
  nav.tab('stats');
  arrive();
  assert.deepEqual(app.view, view('stats'));
  assert.equal(app.scroll, 300);
  nav.tab('stats'); // already on the list
  assert.deepEqual([size(), index()], [2, 0]);
});

test('switching tabs replaces the entry; without the list behind it is replaced', () => {
  const { nav, app, size, index, pending } = setup();
  nav.tab('stats');
  nav.open({ statsId: 'e' });
  nav.open({ tab: 'history', historyId: 't' });
  nav.leave(); // behind is the exercise, not the list of trainings
  assert.ok(!pending());
  assert.deepEqual(app.view, view('history', null, 'e'));
  nav.tab('data');
  assert.deepEqual([size(), index()], [3, 2]);
});

test('an id that no longer exists shows the list; a foreign state keeps the view', () => {
  const { nav, app, arrive } = setup();
  nav.tab('history');
  nav.open({ historyId: 't' });
  nav.open({ tab: 'stats', statsId: 'e' });
  app.gone.add('t');
  arrive(1);
  assert.deepEqual(app.view, view('history'));
  nav.pop({ foreign: true });
  assert.deepEqual(app.view, view('history'));
});

test('a stale previous view after going forward still ends on the list', () => {
  const { nav, app, arrive } = setup();
  nav.tab('history');
  nav.open({ historyId: 't' });
  arrive(0);
  nav.tab('data');
  arrive(1); // forward
  nav.leave();
  arrive();
  assert.deepEqual(app.view, view('history'));
});

test('after a finished workout, back leads to the list of trainings, without a second one', () => {
  const first = setup();
  first.nav.finish('t');
  assert.deepEqual(first.app.view, view('history', 't'));
  first.arrive(0);
  assert.deepEqual(first.app.view, view('history'));

  const { nav, app, size, index } = setup();
  nav.tab('history');
  nav.open({ historyId: 'old' });
  nav.tab('training');
  nav.finish('t');
  assert.deepEqual(app.view, view('history', 't'));
  assert.deepEqual([size(), index()], [2, 1]);
});

const editor = (more = {}) => ({ ...view('data'), editor: true, ...more });

test('editor: one level up at a time, the list is the data tab', () => {
  const exercise = editor({ editRoutine: 'r', editExercise: 'x', editSlot: '0.0' });
  assert.deepEqual(parentView(exercise), editor({ editRoutine: 'r' }));
  assert.deepEqual(parentView(editor({ editRoutine: 'r' })), editor());
  assert.deepEqual(parentView(editor()), view('data'));
  assert.deepEqual(listView(exercise), view('data'));
  assert.ok(!showsList(editor(), 'data'));
  assert.deepEqual(readEntry(makeEntry(exercise, editor({ editRoutine: 'r' }))).view, exercise);
  assert.equal(readEntry({ app: 'workout-tracker', view: { ...view('data'), editRoutine: 5 } }), null);
});

function deep() {
  const s = setup();
  s.nav.tab('data');
  s.app.scroll = 10;
  s.nav.open({ editor: true });
  s.app.scroll = 20;
  s.nav.open({ editRoutine: 'r' });
  s.app.scroll = 30;
  s.nav.open({ editExercise: 'x', editSlot: '0.0' });
  return s;
}

test('editor: back and up go one level and restore the scroll position', () => {
  const { nav, app, arrive, index } = deep();
  nav.up();
  nav.up(); // double tap
  arrive();
  assert.deepEqual([app.view, app.scroll, index()], [editor({ editRoutine: 'r' }), 30, 2]);
  arrive(1); // back swipe
  assert.deepEqual([app.view, app.scroll], [editor(), 20]);
  nav.up();
  arrive();
  assert.deepEqual([app.view, app.scroll, index()], [view('data'), 10, 0]);
});

test('editor: tapping the open tab goes back to the list through all levels', () => {
  const { nav, app, arrive, index, pending } = deep();
  nav.tab('data');
  arrive();
  assert.ok(pending());
  arrive();
  arrive();
  assert.ok(!pending());
  assert.deepEqual([app.view, app.scroll, index()], [view('data'), 10, 0]);
});

test('editor: after switching tabs, up still finds the entry behind', () => {
  const { nav, pending } = deep();
  nav.tab('training');
  nav.tab('data');
  nav.up(); // behind is still the routine
  assert.ok(pending());
});

test('editor: whatever is gone or not allowed is dropped', () => {
  const plan = { exercises: [{ id: 'x' }], routines: [{ id: 'r', blocks: [{ slots: [{ exerciseId: 'x' }] }] }] };
  const open = editor({ editRoutine: 'r', editExercise: 'x', editSlot: '0.0' });
  assert.deepEqual(knownEditor(open, plan, null), open);
  assert.deepEqual(knownEditor(open, plan, { session: {} }), view('data'));
  assert.deepEqual(knownEditor(open, null, null), view('data'));
  assert.deepEqual(knownEditor({ ...open, editRoutine: 'gone' }, plan, null), editor());
  assert.deepEqual(knownEditor({ ...open, editExercise: 'gone' }, plan, null), editor({ editRoutine: 'r' }));
  assert.deepEqual(knownEditor({ ...open, editSlot: '1.0' }, plan, null), editor({ editRoutine: 'r', editExercise: 'x' }));
});

test('back with an open dialog closes it and changes neither view nor history', () => {
  const { nav, app, arrive, size, index, pending } = deep();
  const open = app.view;
  app.dialogs = 2;
  const { rendered } = app;
  for (let i = 0; i < 2; i += 1) {
    arrive(2); // the back gesture
    assert.ok(pending());
    arrive(); // on the way to where it was
    assert.deepEqual([app.view, app.scroll, app.rendered, index(), size(), pending()], [open, 0, rendered, 3, 4, false]);
  }
  assert.equal(app.dialogs, 0);
  nav.up();
  arrive();
  assert.deepEqual(app.view, editor({ editRoutine: 'r' }));
});

test('a forward gesture or a foreign state with an open dialog also stays', () => {
  const { app, arrive, index } = deep();
  arrive(1);
  app.dialogs = 1;
  arrive(2); // forward
  arrive();
  assert.deepEqual([app.view, index()], [editor(), 1]);
});

test('the position in the history survives a reload', () => {
  const { nav, history, app, arrive, index } = deep();
  nav.start();
  assert.equal(history.state.pos, 3);
  app.dialogs = 1;
  arrive(2);
  arrive();
  assert.equal(index(), 3);
});

test('for a moment after the view changed, a second tap counts as part of the first', () => {
  let time = 1000;
  const { nav, arrive } = setup(() => time);
  assert.ok(!nav.justMoved(time));
  nav.tab('stats');
  time = 2000;
  nav.open({ statsId: 'e' });
  assert.ok(nav.justMoved(2000));
  assert.ok(nav.justMoved(2349));
  assert.ok(!nav.justMoved(2350));
  time = 3000;
  nav.leave(); // the view only changes once the browser has gone back
  assert.ok(!nav.justMoved(3000));
  time = 3100;
  arrive();
  assert.ok(nav.justMoved(3200));
  time = 4000;
  nav.tab('stats'); // already on the list: nothing changes
  assert.ok(!nav.justMoved(4000));
});

test('a screen replaced without navigating, as by starting a workout, swallows the second tap too', () => {
  let time = 1000;
  const { nav } = setup(() => time);
  nav.moved();
  assert.ok(nav.justMoved(1100));
  assert.ok(!nav.justMoved(1350));
});

test('going back by gesture or button pauses taps, going back by the tab bar does not', () => {
  let time = 0;
  const { nav, app, arrive } = setup(() => time);
  nav.tab('history');
  nav.tab('stats');
  assert.ok(!nav.justMoved(time));
  nav.open({ statsId: 'e' });
  time = 1000;
  nav.tab('stats');
  arrive();
  assert.deepEqual(app.view, view('stats'));
  assert.ok(!nav.justMoved(time));
  nav.open({ statsId: 'e' });
  time = 2000;
  arrive(0); // back swipe or back button
  assert.deepEqual(app.view, view('stats'));
  assert.ok(nav.justMoved(time));
});

test('render learns which kind of change of screen it draws, none for the back gesture', () => {
  const kinds = [];
  const stack = [null];
  let index = 0;
  const history = {
    get state() { return stack[index]; },
    replaceState(data) { stack[index] = data; },
    pushState(data) { stack.splice(++index, Infinity, data); },
    back() { index -= 1; },
  };
  let current = view('training');
  const nav = createNav({
    history,
    get: () => current,
    set: (next) => { current = next; },
    known: (v) => v,
    scroll: () => 0,
    render: (_, kind) => kinds.push(kind),
  });
  const arrive = () => nav.pop(history.state);
  const last = () => kinds.at(-1);
  nav.start();
  nav.tab('stats');
  assert.equal(last(), 'tab');
  nav.open({ statsId: 'e' });
  assert.equal(last(), 'open');
  nav.up();
  arrive();
  assert.equal(last(), 'back');
  nav.open({ statsId: 'e' });
  nav.tab('stats'); // the tab of the detail leads to its list
  arrive();
  assert.equal(last(), 'back');
  nav.open({ statsId: 'e' });
  history.back(); // the system's own
  arrive();
  assert.equal(last(), undefined);
  nav.finish('t');
  assert.equal(last(), 'new');
});

test('each tab gets its position back while it shows the same content', () => {
  const { nav, app, arrive } = setup();
  nav.tab('history');
  app.scroll = 300;
  nav.tab('training');
  assert.equal(app.scroll, 0, 'not seen before');
  app.scroll = 40;
  nav.tab('history');
  assert.equal(app.scroll, 300, 'the list');
  nav.open({ historyId: 't' });
  app.scroll = 120;
  nav.tab('training');
  assert.equal(app.scroll, 40);
  nav.tab('history');
  assert.equal(app.scroll, 120, 'the detail left open');
  nav.leave(); // the history entry has its own position
  arrive();
  assert.equal(app.scroll, 300);

  // Another detail of the same tab, reached from elsewhere, starts at the top.
  nav.tab('stats');
  nav.open({ tab: 'history', historyId: 'u' });
  assert.equal(app.scroll, 0);
  app.scroll = 70;
  nav.tab('data');
  nav.tab('history');
  assert.equal(app.scroll, 70);
});

test('after a finished workout the start page is at its top', () => {
  const { nav, app } = setup();
  app.scroll = 500;
  nav.finish('t');
  nav.tab('training');
  assert.equal(app.scroll, 0);
});

test('a screen is told apart by its own tab only', () => {
  assert.ok(sameScreen(view('stats', 't', 'e'), view('stats', null, 'e')));
  assert.ok(!sameScreen(view('stats', null, 'e'), view('stats')));
  assert.ok(!sameScreen(view('stats'), view('history')));
  assert.ok(sameScreen(view('training', 't'), view('training')));
});

test('back leads to another tab only from the screen opened there, while the origin exists', () => {
  const [from, to] = [view('history', 't'), view('stats', 't', 'e')];
  const entry = makeEntry(to, from, 0, 1, to);
  const all = (v) => v;
  assert.deepEqual(originOf(entry, to, all), from);
  assert.deepEqual(originOf(readEntry(entry), to, all), from, 'kept by the history');
  assert.equal(originOf(entry, view('stats', 't'), all), null, 'another screen');
  assert.equal(originOf(entry, to, (v) => ({ ...v, historyId: null })), null, 'the training is gone');
  assert.equal(originOf(makeEntry(to, from), to, all), null, 'not opened from there');
  assert.equal(originOf(makeEntry(to, null, 0, 0, to), to, all), null);
  assert.equal(originOf(null, to, all), null);
});

test('back returns to the tab a detail was opened from, with its scroll position', () => {
  const { nav, app, arrive, size } = setup();
  nav.tab('history');
  nav.open({ historyId: 't' });
  assert.ok(!nav.returns(), 'from the list of the same tab');
  app.scroll = 200;
  nav.open({ tab: 'stats', statsId: 'e' });
  assert.ok(nav.returns());
  nav.tab('data');
  assert.ok(!nav.returns());
  nav.tab('stats');
  assert.ok(nav.returns(), 'the screen is back');
  nav.back();
  nav.back(); // double tap
  arrive();
  assert.deepEqual(app.view, view('history', 't', null));
  assert.equal(app.scroll, 200);
  nav.back(); // one level up
  arrive();
  assert.deepEqual(app.view, view('history'));
  assert.equal(size(), 3);
});

test('further levels keep their way back, and a deleted origin means one level up', () => {
  const { nav, app, arrive } = setup();
  nav.tab('history');
  nav.open({ historyId: 't' });
  nav.open({ tab: 'stats', statsId: 'e' });
  nav.open({ tab: 'history', historyId: 'u' });
  nav.back();
  arrive();
  assert.equal(app.view.statsId, 'e');
  assert.ok(nav.returns());
  app.gone.add('t');
  assert.ok(!nav.returns());
  nav.back(); // to the list of the evaluation
  assert.equal(app.view.tab, 'stats');
  assert.equal(app.view.statsId, null);
});

test('after a reload back goes one level up', () => {
  const { nav, app } = setup();
  nav.tab('history');
  nav.open({ historyId: 't' });
  nav.open({ tab: 'stats', statsId: 'e' });
  nav.start();
  assert.ok(!nav.returns());
  nav.back();
  assert.deepEqual(app.view, view('stats', 't'));
});

test('the editor opened from the training tab leads back there', () => {
  const { nav, app, arrive } = setup();
  nav.open({ tab: 'data', editor: true });
  assert.ok(nav.returns());
  nav.open({ editRoutine: 'r' });
  assert.ok(!nav.returns());
  nav.back();
  arrive();
  assert.ok(nav.returns());
  nav.back();
  arrive();
  assert.deepEqual(app.view, view('training'));
});
