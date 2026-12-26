// Views and their history entries, for the back swipe (iOS) and back button (Android). The URL never changes.
// A view is { tab, historyId, statsId }, in the plan editor (tab data) also { editor, editRoutine, editExercise,
// editSlot }, which are left out while unset. An entry also knows the view of the entry before it, and the
// screen that was opened from there on another tab, whose back button leads there again.

/** @typedef {import('./types.js').View} View */
const APP = 'workout-tracker';
// A double tap on „‹ Zurück“ must not open what appears under the finger.
const SETTLE_MS = 350;
const TABS = ['training', 'stats', 'history', 'data'];
const DETAIL = { stats: 'statsId', history: 'historyId' };
// The editor's fields, each level with the ones that only exist below it.
const EDITOR = ['editor', 'editRoutine', 'editExercise', 'editSlot'];

const isId = (id) => id === null || typeof id === 'string';
const isOptionalId = (id) => id === undefined || isId(id);
const isView = (v) => !!v && TABS.includes(v.tab) && isId(v.historyId) && isId(v.statsId)
  && (v.editor === undefined || v.editor === true) && EDITOR.slice(1).every((key) => isOptionalId(v[key]));

/** The view with only the fields it needs. */
export const compact = (v) => ({
  tab: v.tab,
  historyId: v.historyId,
  statsId: v.statsId,
  ...Object.fromEntries(EDITOR.filter((key) => v[key]).map((key) => [key, v[key]])),
});

/** @param {View} a @param {View} b */
export const sameView = (a, b) => ['tab', 'historyId', 'statsId', ...EDITOR]
  .every((key) => (a[key] || null) === (b[key] || null));

const without = (view, keys) => compact({ ...view, ...Object.fromEntries(keys.map((key) => [key, null])) });

/** One level up, or the view itself if it is the list of its tab. */
export function parentView(view) {
  const detail = DETAIL[view.tab];
  if (detail) return view[detail] === null ? view : { ...view, [detail]: null };
  if (view.tab !== 'data' || !view.editor) return view;
  if (view.editExercise) return without(view, ['editExercise', 'editSlot']);
  if (view.editRoutine) return without(view, ['editRoutine']);
  return without(view, EDITOR);
}

export function listView(view) {
  const parent = parentView(view);
  return sameView(parent, view) ? view : listView(parent);
}

export const showsList = (view, tab) => !!view && view.tab === tab && sameView(listView(view), view);

/**
 * The view without whatever the editor cannot show: it is closed without a plan or during a workout,
 * and routines, exercises or slots that are gone are dropped.
 */
export function knownEditor(view, plan, active) {
  if (!view.editor || !plan || active) return without(view, EDITOR);
  const routine = plan.routines.find((r) => r.id === view.editRoutine);
  const gone = view.editRoutine && !routine ? ['editRoutine', 'editExercise', 'editSlot'] : [];
  if (view.editExercise && !plan.exercises.some((e) => e.id === view.editExercise)) gone.push('editExercise', 'editSlot');
  const [b, s] = (view.editSlot ?? '').split('.');
  if (view.editSlot && routine?.blocks[b]?.slots[s]?.exerciseId !== view.editExercise) gone.push('editSlot');
  return without(view, gone);
}

const SCREEN = { training: [], stats: ['statsId'], history: ['historyId'], data: EDITOR };

/** Whether both views put the same on screen, whatever the other tabs hold. */
export const sameScreen = (a, b) => a.tab === b.tab && SCREEN[a.tab].every((key) => (a[key] || null) === (b[key] || null));

/**
 * The view to go back to from `view`, if that screen was opened from another tab and it still exists,
 * which `known` tells. Null where back means one level up.
 */
export function originOf(entry, view, known) {
  const { opened, prev } = entry ?? {};
  return opened && prev && prev.tab !== view.tab && sameScreen(opened, view) && sameScreen(known(prev), prev)
    ? prev : null;
}

// `pos` counts the entries, which tells how far the history moved.
export const makeEntry = (view, prev, scroll = 0, pos = 0, opened = null) =>
  ({ app: APP, view: compact(view), prev: prev && compact(prev), scroll, pos, ...(opened && { opened: compact(opened) }) });

/** Null for a missing or foreign history state. */
export function readEntry(data) {
  if (data?.app !== APP || !isView(data.view)) return null;
  return makeEntry(data.view, isView(data.prev) ? data.prev : null, data.scroll > 0 ? data.scroll : 0,
    data.pos > 0 ? data.pos : 0, isView(data.opened) ? data.opened : null);
}

/**
 * get() returns the current view, set(view, { tabSwitch }) shows it in the state, scroll() is the position of
 * the page, which each tab gets back on returning to it, render(scroll)
 * draws it (scroll null keeps the position; kind is 'tab', 'open', 'back' or 'new' (a finished training) for
 * another screen reached within the app, and unset otherwise, as after the system's back gesture, which the
 * system animates itself),
 * known(view) drops ids that no longer exist, dismiss() answers
 * the back gesture for an open dialog and returns whether there was one, now() is the clock of event times.
 */
export function createNav({ history, get, set, known, scroll, render, dismiss = () => false, now = () => performance.now() }) {
  let movedAt = -Infinity; // when another screen last appeared under the finger
  let leaving = null; // the view history.back() is on its way to; it is asynchronous
  let leavingByTab = false; // whether the tab bar asked for that
  let pos = 0; // of the current entry
  let staying = false; // on the way back to the entry that was left while a dialog was open
  const places = new Map(); // tab -> where it was left: { view, top }
  const current = () => readEntry(history.state);
  const prev = () => current()?.prev ?? null;
  const origin = () => originOf(current(), get(), known);
  const replace = (view, before = prev(), top = 0, opened = current()?.opened) =>
    history.replaceState(makeEntry(view, before, top, pos, opened), '');
  const add = (view, before) =>
    history.pushState(makeEntry(view, before, 0, ++pos, view.tab !== before.tab ? view : null), '');
  // The tab bar lies outside the page: a double tap there cannot hit the new view, so it starts no pause.
  const show = (view, { tabSwitch = false, byTab = false } = {}) => {
    leaving = null;
    places.set(get().tab, { view: get(), top: scroll() });
    if (!byTab && !sameView(get(), view)) movedAt = now();
    set(view, { tabSwitch });
  };

  function push(view) {
    const from = get();
    replace(from, prev(), scroll());
    show(view);
    add(view, from);
    render(0, 'open');
  }

  // Goes to `target`, an ancestor of the current view: back through the history where its entries are known.
  function goUp(target, byTab = false) {
    if (leaving) return;
    const from = get();
    if (sameView(target, from)) {
      show(target, { tabSwitch: true });
      render(0);
      return;
    }
    const before = prev();
    if (before && (sameView(before, parentView(from)) || (showsList(target, target.tab) && showsList(before, target.tab)))) {
      leaving = target;
      leavingByTab = byTab;
      history.back();
    } else {
      show(target, { byTab });
      replace(target);
      render(0, 'back');
    }
  }

  // To the screen of another tab that this one was opened from.
  function goBack(target) {
    if (leaving) return;
    leaving = target;
    leavingByTab = false;
    history.back();
  }

  /** Back to the list of the current tab. */
  const leave = (byTab) => goUp(listView(get()), byTab);

  return {
    leave: () => leave(),

    /** For a screen replaced without navigating: a workout started or discarded, data restored. */
    moved: () => { movedAt = now(); },

    /** Whether a tap at this time follows a change of screen too closely to be meant for the new one. */
    justMoved: (time) => time - movedAt < SETTLE_MS,

    /** One level up. */
    up: () => goUp(parentView(get())),

    /** Whether back() leads to the screen of another tab. */
    returns: () => !!origin(),

    /** For the back button: to where this screen was opened from, else one level up. */
    back() {
      const target = origin();
      if (target) goBack(target);
      else goUp(parentView(get()));
    },

    start() {
      pos = readEntry(history.state)?.pos ?? 0; // kept over a reload
      replace(get(), null);
    },

    /** Opens a detail, given as the parts of the view that change. */
    open(change) {
      const view = { ...get(), ...change };
      if (!sameView(view, get())) push(view);
    },

    tab(tab) {
      if (tab === get().tab) { leave(true); return; }
      const view = { ...get(), tab };
      show(view, { tabSwitch: true, byTab: true });
      replace(view);
      const place = places.get(tab);
      // The position is only good while the tab still shows the same.
      render(place && sameScreen(place.view, view) ? place.top : 0, 'tab');
    },

    /** Shows a training in such a way that going back leads to the list of trainings. */
    finish(historyId) {
      const detail = { ...get(), tab: 'history', historyId };
      if (showsList(prev(), 'history')) { // the list is already behind: no second one
        show(detail);
        places.delete('training');
        replace(detail);
        render(0, 'new');
        return;
      }
      const list = { ...detail, historyId: null };
      show(list);
      places.delete('training'); // the finished workout's position means nothing on the start page
      replace(list);
      add(detail, list);
      show(detail);
      render(0, 'new');
    },

    /** After the state changed without navigating: the current entry follows. */
    sync() {
      if (!leaving) replace(get()); // the entry being left does not matter
    },

    /** For popstate, with the state of the entry now current. */
    pop(data) {
      const entry = readEntry(data);
      if (staying) {
        staying = false;
        return;
      }
      // A dialog takes the back gesture for itself: the view stays, and so does the history.
      if (!leaving && dismiss()) {
        staying = true;
        const steps = entry ? pos - entry.pos : 0;
        if (steps) history.go(steps);
        else history.forward(); // go(0) would reload
        return;
      }
      if (entry) pos = entry.pos;
      const list = leaving;
      // Several levels up: on to the entry before while that still leads there.
      if (list && entry && !sameView(entry.view, list) && entry.view.tab === list.tab && !showsList(entry.view, list.tab)
        && entry.prev && sameView(entry.prev, parentView(entry.view))) {
        history.back();
        return;
      }
      let view = entry ? entry.view : get();
      let top = entry ? entry.scroll : null;
      // The entry behind can differ from what was remembered (after going forward again).
      if (list) {
        view = list;
        const there = entry && (sameView(entry.view, list)
          || (showsList(list, list.tab) && showsList(entry.view, list.tab)));
        top = there ? entry.scroll : 0;
      }
      view = known(view);
      const byTab = !!list && leavingByTab;
      show(view, { byTab });
      replace(view, entry?.prev ?? null, top ?? 0, entry?.opened ?? null);
      render(top, list ? 'back' : undefined);
    },
  };
}
