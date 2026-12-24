// Views and their history entries, for the back swipe (iOS) and back button (Android). The URL never changes.
// A view is { tab, historyId, statsId }; an entry also knows the view of the entry before it.
const APP = 'workout-tracker';
const TABS = ['training', 'stats', 'history', 'data'];
const DETAIL = { stats: 'statsId', history: 'historyId' };

const isId = (id) => id === null || typeof id === 'string';
const isView = (v) => !!v && TABS.includes(v.tab) && isId(v.historyId) && isId(v.statsId);
const copy = ({ tab, historyId, statsId }) => ({ tab, historyId, statsId });

export const sameView = (a, b) => a.tab === b.tab && a.historyId === b.historyId && a.statsId === b.statsId;

export const listView = (view) => (DETAIL[view.tab] ? { ...view, [DETAIL[view.tab]]: null } : view);

export const showsList = (view, tab) => !!view && view.tab === tab && (!DETAIL[tab] || view[DETAIL[tab]] === null);

export const makeEntry = (view, prev, scroll = 0) => ({ app: APP, view: copy(view), prev: prev && copy(prev), scroll });

/** Null for a missing or foreign history state. */
export function readEntry(data) {
  if (data?.app !== APP || !isView(data.view)) return null;
  return makeEntry(data.view, isView(data.prev) ? data.prev : null, data.scroll > 0 ? data.scroll : 0);
}

/**
 * get() returns the current view, set(view, { tabSwitch }) shows it in the state, render(scroll)
 * draws it (null keeps the position), known(view) drops ids that no longer exist.
 */
export function createNav({ history, get, set, known, scroll, render }) {
  let leaving = null; // the list history.back() is on its way to; it is asynchronous
  const prev = () => readEntry(history.state)?.prev ?? null;
  const replace = (view, before = prev(), top = 0) => history.replaceState(makeEntry(view, before, top), '');
  const show = (view, options) => { leaving = null; set(view, options); };

  function push(view) {
    const from = get();
    replace(from, prev(), scroll());
    show(view);
    history.pushState(makeEntry(view, from), '');
    render(0);
  }

  /** Back to the list of the current tab. */
  function leave() {
    if (leaving) return;
    const from = get();
    const list = listView(from);
    if (sameView(list, from)) {
      show(list, { tabSwitch: true });
      render(0);
    } else if (showsList(prev(), list.tab)) {
      leaving = list;
      history.back();
    } else {
      show(list);
      replace(list);
      render(0);
    }
  }

  return {
    leave,

    start() {
      replace(get(), null);
    },

    /** Opens a detail, given as the parts of the view that change. */
    open(change) {
      const view = { ...get(), ...change };
      if (!sameView(view, get())) push(view);
    },

    tab(tab) {
      if (tab === get().tab) { leave(); return; }
      const view = { ...get(), tab };
      show(view, { tabSwitch: true });
      replace(view);
      render(0);
    },

    /** Shows a training in such a way that going back leads to the list of trainings. */
    finish(historyId) {
      const detail = { ...get(), tab: 'history', historyId };
      if (showsList(prev(), 'history')) { // the list is already behind: no second one
        show(detail);
        replace(detail);
        render(0);
        return;
      }
      const list = { ...detail, historyId: null };
      show(list);
      replace(list);
      history.pushState(makeEntry(detail, list), '');
      show(detail);
      render(0);
    },

    /** After the state changed without navigating: the current entry follows. */
    sync() {
      replace(get());
    },

    /** For popstate, with the state of the entry now current. */
    pop(data) {
      const entry = readEntry(data);
      const list = leaving;
      let view = entry ? entry.view : get();
      let top = entry ? entry.scroll : null;
      // The entry behind can differ from what was remembered (after going forward again).
      if (list) {
        view = list;
        top = entry && showsList(entry.view, list.tab) ? entry.scroll : 0;
      }
      view = known(view);
      show(view);
      replace(view, entry?.prev ?? null, top ?? 0);
      render(top);
    },
  };
}
