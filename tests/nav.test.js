import test from 'node:test';
import assert from 'node:assert/strict';
import { createNav, listView, makeEntry, readEntry, showsList } from '../nav.js';

const view = (tab, historyId = null, statsId = null) => ({ tab, historyId, statsId });

// Like the browser: back() and forward() only take effect with arrive().
function setup() {
  const stack = [null];
  let index = 0;
  let target = null;
  const history = {
    get state() { return stack[index]; },
    replaceState(data) { stack[index] = structuredClone(data); },
    pushState(data) { stack.splice(++index, Infinity, structuredClone(data)); },
    back() { assert.equal(target, null, 'went back twice'); target = index - 1; },
  };
  const app = { view: view('training'), scroll: 0, gone: new Set() };
  const nav = createNav({
    history,
    get: () => app.view,
    set: (next) => { app.view = next; },
    known: (v) => (app.gone.has(v.historyId) ? { ...v, historyId: null } : v),
    scroll: () => app.scroll,
    render: (scroll) => { if (scroll !== null) app.scroll = scroll; },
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
