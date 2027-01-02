# Workout tracker

A PWA for one person to log strength training on iPhone and Android: sets, rest timer, last values,
progression advice, evaluation. Static ES modules served by GitHub Pages: no build step, no dependencies,
no server. The one request to another origin is the optional AI summary (Google, the user's own key).
The interface is German, code and comments are English.

Concept, rules of progression and data formats: [plan.md](plan.md) (German). Read the part you change.

## Files

Pure modules (no DOM, no storage; tested):

- `progression.js` suggested weights and repetitions, also during the workout; weight steps, history
- `logic.js` warm-ups, creating and changing workouts, formatting of sets and numbers
- `shorten.js` which exercises and sets fit into less time, before and during a workout
- `plan.js` editing the plan, own exercises, the exercise library
- `stats.js` evaluation: loads, records, trends, summaries
- `muscles.js` muscles per exercise name, sets per muscle
- `formats.js` plan validation, limits, backup and history files, CSV
- `aireport.js` the text to hand to an AI, and the prompt of the summary of a training
- `advice.js` the change of the plan advised with a summary: checks, applying, wording
- `gemini.js` the requests to Google: which model, errors, the answer (`fetch` is passed in)
- `sessions.js` small helpers on session lists, caching per list, last bodyweight
- `links.js` links to exercise videos
- `nav.js` back navigation (history is passed in)

Rest:

- `app.js` state, persistence, rendering the tab, service worker
- `theme.js` look (dark, light, automatic) and colour of this device; a classic script run before the stylesheet
- `db.js` IndexedDB
- `types.js` JSDoc typedefs for the data (nothing imports it at runtime)
- `sw.js` offline cache; `version.js` build number; `scripts/stamp-sw.js`
- `scripts/test.js` runs the tests (selection, largest files first), `scripts/test-reporter.js` says little about them
- `ui/` views: `home`, `workout`, `stats`, `history`, `data` (settings), `plan` (editor)
- `ui/` shared: `dom` (h, patch, dialogs, holding a button), `motion` (every scripted animation), `parts`
  (set fields, wording), `actions` (import, backup, new plan), `picker`, `chart`, `figure` + `body` (path
  data), `share`, `timer`, `shorten` (the sheet with the time and its exercises, before and during a workout),
  `ai` (the jobs of the summaries: when to ask which model, and fetching the answer)

Imports: `app.js` imports views, shared and pure modules. Views import shared and pure modules, never
another view. Shared `ui/` modules never import views. Pure modules import only pure modules.

## Data

A **plan** has exercises and routines (blocks of slots; several slots are a superset). A **session** has
blocks of slots, each with one **entry** (exercise name, load type etc. copied from the plan) and its sets.
The running workout is `{ session, askRir, steps, pace, tickedAt }` (all but `session` are in no file). A finished one may carry the AI summary
(`session.ai`). The note of an exercise is the plan's: a new entry copies it, and one typed in the running workout goes
through `app.setNote()`. `state.ai` (switch and key) and `state.aiJobs` (what is under way with Google) are of this device only.
History hangs on the exercise id. Shapes: `types.js`.
Walking is the metric `minutes` (`isCardio`): a set's `value` is minutes and its `weight` the speed level. It has no
suggestion, RIR, rest, pace factor, muscles or records; `shorten.js` cuts it first, by half at most.

## Rules that are easy to break

- Every change to a finished session replaces the `state.sessions` array. Statistics, records and lists are
  cached by its identity and results are shared: do not change them.
- Every write goes through `write()` in `app.js`, so that a failure is shown.
- Every change to the running workout goes through `app.persist()`, which also lets `ui/ai.js` see the last tick.
- Every change to the running workout goes through `changed()` in `ui/workout.js` (or calls `dropToastAction()`),
  or an older „Rückgängig“ would overwrite it.
- Which block of the running workout is open is derived (`openIndex`: `ui.shown`, a finished block opened by
  hand, else the one with the next set). A change that can move it goes through `moveOn()` or `glideBlocks()`,
  which also keep the place on screen; keep the affected block open with `openBlock()`.
- `set.own` marks values set by hand in the running workout; `dropOwnMarks` keeps it out of files and history.
- Every estimate of a duration takes the factor `paceOf(sessions)` (`logic.js`), learned from the last trainings; a
  running workout keeps the one it started with in `active.pace`.
- A training with `session.minutes` was shortened on purpose: never compare it as a whole with others, and its
  `entry.plannedSets` are not the plan's.
- `shareFile`, the file picker and the `shortcuts://` timer links must run directly inside the tap: no
  `await` before them, or iOS ignores them.
- The Content Security Policy is strict: no inline script, no inline style, no `style` attribute. Draw
  variable sizes with SVG attributes, classes or custom properties (`h('i', { vars: { '--share': 0.3 } })`).
- Colours, shadows and radii are variables at the top of `style.css`, once per look; no colour further down.
  `tests/colors.test.js` checks their contrasts. `color-mix` only inside `@supports`: with `var()` in it, a
  fallback in the same rule does not work.
- Animations only follow what has already happened. Scripted ones go through `animate()` in `ui/motion.js`,
  which respects reduced motion, and leave nothing behind. `glideBlocks()` lays out and scrolls once, then
  moves only transforms, clip-paths and opacity: a height or `scrollTop` animated by script stutters on iOS. `patch()` keeps elements, so CSS transitions work
  across renders and `@keyframes` run only for new elements.
- Views return new nodes on every render and `patch()` morphs them into the page. Keep `data-key` stable,
  and keep state outside of closures that must survive a render (focus and caret do).
- A detail view starts with `backBar()` of `ui/parts.js`; `nav.js` decides where it leads. Do not add classes to
  elements inside `<main>` from outside, the next `patch()` removes them.
- `#bottom` (rest timer, toast, tab bar) floats over `main`; `--bar-space` in `style.css` is what it covers. Never
  `position: fixed` there. `main` keeps that as padding and scroll padding; code that compares positions with
  main's lower edge subtracts it (`viewBottom()` in `ui/motion.js`).
- Dialogs go through `present()` in `ui/dom.js`. A sheet also goes by a swipe down or a tap beside it; like the
  back gesture, both ask by the `cancel` event and mean „Abbrechen“.
- Lists are groups: `group()` of `ui/parts.js`, or `.rows` with `.nav-row` buttons; `chevron()` where a row leads on,
  `fieldRow()` for one short value. Lists that fill in parts round their own rows (`.months`).
- One of a few side by side is `segmented()` of `ui/parts.js`, or radios in `.segmented`.
- A number with − and + is `stepperRow()` of `ui/parts.js`, in the workout, the history and the plan editor.
- Rows that `glideItems()` (`ui/motion.js`) moves carry `data-glide`, a name that stays with the item, unlike
  the positional `data-key`. An element around another takes it along, so all places are measured before anything
  moves.
- Every new file of the app goes into the precache list in `sw.js`.
- Texts shown to the user are German.
- The user's key for Google goes only into the `x-goog-api-key` header: never into a file, an address, an error text
  or the console. The summary prompt holds no body weight and no notes. Switched off, nothing is asked any more; only
  what is still at Google is taken off it. Every request counts against a free quota of 20 per model and day: keep the
  limits, look for an answer before asking anew, never Flash-Lite, never the header `Api-Revision`.
  Whatever removes or replaces trainings calls `forgetAi()` first, or a late answer would bring them back.
- Real plans and training data never enter the repository. Tests use invented numbers only.
- Import formats stay backwards compatible: older plans (warm-ups as lists), backups and history files must
  import.
- Minimum versions are iOS 15.4 and Chrome 98, without polyfills; see plan.md before using anything newer.

## Who does the work

1. Every task goes to a Sonnet agent first (Agent tool, `model: "sonnet"`), briefed with the goal, the files and
   what to test.
2. Look at its output yourself (diff, tests, screens) and send corrections back to the same agent.
3. Only if points stay open after that, or it becomes clear that Sonnet is not enough, use an Opus agent
   (`model: "opus"`) until the problem is solved.

## Working on it

```sh
npm start    # http://localhost:8080
npm test     # node:test, no packages needed
npm run test:browser   # the whole app in Chromium, about 3 min on 4 cores; needs Playwright, else it is skipped
npm run test:browser -- history walk   # only the files whose name contains one of these
npm run test:browser -- --changed      # only the files that changes since origin/main can affect
```

**For agents:** develop with a selection, run both full suites once at the end (before a release), and read only the
summary: a green run is one line (`scripts/test-reporter.js`), a failure says file, test, message and stack.
`--slowest` lists the slowest tests, `TEST_FULL=1` gives node's full output, `TEST_CONCURRENCY` the files run at once.
A changed app file makes `--changed` run everything.

Run both before a release. In `tests/browser/`, look things up by role and name through `helpers.js`; its `click()`
waits until the app takes taps again (see `SETTLE_MS` in `nav.js`). Rules of the iPhone itself (WebKit, Shortcuts,
share sheet) can only be checked on a device.

After changing app files: `git fetch origin main && npm run stamp`. It raises `BUILD` in `version.js` one
above the released one and writes the content hash into `sw.js`; without it devices do not get the update,
and one test fails.
