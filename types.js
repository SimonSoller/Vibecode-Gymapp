// The shapes of the data, as JSDoc typedefs for readers and editors. Nothing imports this file at runtime.
// Use them as `/** @typedef {import('./types.js').Plan} Plan */`.

/** @typedef {'external' | 'bodyweight' | 'assisted'} LoadType For 'assisted' the weight is assistance: less is harder. */
/** @typedef {'reps' | 'seconds' | 'minutes'} Metric What the `value` of a set counts. 'minutes' is walking. */
/** @typedef {'classic' | 'dynamic'} Progression */
/** @typedef {0 | 1 | 2 | null} Rir Repetitions in reserve; 2 means 2 or more, null not entered. */

// ---------- Plan ----------

/**
 * @typedef {object} Exercise As validatePlan returns it.
 * @property {string} id stays the same across plans; the history hangs on it
 * @property {string} name
 * @property {LoadType} loadType
 * @property {Metric} metric
 * @property {Progression} progression
 * @property {number[]} range [from, to] repetitions or seconds; for a walk twice its planned minutes
 * @property {number} restSeconds
 * @property {number} startWeight only used without history; for a walk the speed level
 * @property {number | null} weightStep
 * @property {number[] | null} weights ascending; replaces weightStep if set
 * @property {object[]} warmup one empty object per warm-up set: only the length counts
 * @property {object[]} sets one empty object per work set: only the length counts
 * @property {string} note
 */

/**
 * @typedef {object} Slot
 * @property {string} exerciseId
 * @property {string[]} alternatives other exercise ids
 * @property {number | null} setCount fewer work sets in this routine, null: the exercise's own
 */

/** @typedef {{ slots: Slot[] }} Block More than one slot is a superset. */
/** @typedef {{ id: string, name: string, blocks: Block[] }} Routine */
/** @typedef {{ schemaVersion: number, name: string, exercises: Exercise[], routines: Routine[] }} Plan */

/**
 * A routine shortened to a time (see shorten.js). `sets`: work sets today per slot, in the order of the
 * routine, 0: left out; `walk`: only if a walk is shortened, its minutes today per slot, else null;
 * `seconds`: of the whole workout; `fits`: whether that is within the time.
 * @typedef {{ sets: number[], walk?: (number | null)[], seconds: number, fits: boolean }} Shortened
 */

/**
 * @typedef {object} LibraryItem An exercise from the plan or rebuilt from the history (see library in plan.js).
 * @property {Exercise} exercise
 * @property {boolean} inPlan
 * @property {string | null} lastDone startedAt of the latest session with a done work set
 */

// ---------- Sessions ----------

/** @typedef {{ weight: number, value: number }} Values */
/** @typedef {{ weight: number, value: number, rir: Rir }} DoneValues */

/**
 * 'repeat' is no longer suggested; older workouts and files have it.
 * @typedef {'start' | 'increase' | 'more-reps' | 'plus-one' | 'repeat' | 'decrease' | 'hold' | 'reps-first'
 *   | 'after-break' | 'after-long-break' | 'adapted'} Action
 */

/**
 * @typedef {object} WorkoutSet
 * @property {'warmup' | 'work'} type only work sets are evaluated
 * @property {number} weight for a walk the speed level, 0: not given
 * @property {number} value repetitions, seconds or (walk) whole minutes
 * @property {Rir} rir
 * @property {boolean} done
 * @property {boolean} [own] weight or repetitions set by hand; only in the running workout
 * @property {Action | null} action why the suggestion is what it is
 * @property {Values | null} suggestion null for sets added by hand
 * @property {DoneValues | null} previous this set of the last session with the exercise
 */

/**
 * @typedef {object} Entry One exercise within a session. Name, load type and so on are copied from the plan,
 * so that old sessions stay readable after the plan changed.
 * @property {string} exerciseId
 * @property {string} exerciseName
 * @property {LoadType} loadType
 * @property {Metric} metric
 * @property {number[]} range
 * @property {number} restSeconds
 * @property {number} plannedSets work sets planned
 * @property {string} note
 * @property {WorkoutSet[]} sets warm-ups first
 */

/** @typedef {{ options: string[], setCount: number | null, entry: Entry }} SessionSlot `options`: ids to switch between. */

/**
 * @typedef {object} Session
 * @property {number} schemaVersion
 * @property {string} id
 * @property {string} startedAt ISO time
 * @property {string | null} endedAt null while it is the running workout
 * @property {string} planName
 * @property {string} routineId
 * @property {string} routineName
 * @property {number | null} bodyweight in kg, as entered that day
 * @property {number} [minutes] the time the training was cut to (15 to 180); not there if nothing was cut
 * @property {{ slots: SessionSlot[] }[]} blocks
 * @property {Summary} [ai] the AI summary of a finished training
 */

/**
 * The one change of the plan advised with a summary (see advice.js).
 * @typedef {{ exerciseId: string, kind: 'sets' | 'rest' | 'range', value: number, to?: number, from?: number }} Change
 * `value`: number of sets, seconds of rest or lower end of the range, then `to` is the upper one. `from`: the
 * planned sets, kept for a shortened training, whose entries say fewer.
 */

/** @typedef {{ strong: string, watch: string, next: string, model: string, change?: Change }} Summary `model`: its display name. */

/**
 * The AI summary on this device; in no file.
 * `tested`: Google has answered with this key and has not refused it since.
 * @typedef {{ on: boolean, key: string, tested: boolean }} Ai
 */

/**
 * One request to Google for a summary. `id`: of the interaction it runs as, to ask for its answer; null before
 * Google has taken it, and with `fallback`, a request that is waited for. Once it has ended: `ended` (ms),
 * `kind` of the failure and `result` in our own words. `why`: what made it a fallback. `next`: after a start
 * without an answer, ask `again` at once or `wait` for this model from then on.
 * @typedef {{ model: string, name: string, at: number, id: string | null, fallback?: boolean, why?: string,
 *   ended?: number, kind?: string, result?: string, next?: 'again' | 'wait' }} AiRequest
 */

/**
 * The summary of one training on its way (see ui/ai.js). `at`: its start, ms; `models`: those to ask, once known.
 * `early`: sent with the last tick, while the workout runs; `print` then tells its text from a later one, and
 * `answer` is what came before „Beenden“.
 * @typedef {{ at: number, models: { id: string, name: string }[] | null, requests: AiRequest[], early?: boolean,
 *   print?: string, answer?: { points: any, model: string } }} AiJob
 */

/**
 * What is under way with Google, by session id; in no file. `failed`: the last failure of a training, so that the
 * app does not ask again by itself too soon or too often. `early`: the running workout that was sent early.
 * @typedef {{ jobs: Record<string, AiJob>,
 *   failed: Record<string, { at: number, again: number, final: boolean }>, early?: string }} AiJobs
 */

/**
 * The running workout. `askRir`: it has started to ask for the RIR at each tick. `steps`: weight steps chosen
 * for exercises the plan does not have. `tickedAt`: when a set was last ticked. None of these is part of any file.
 * `pace`: the factor of its estimates, kept from its start (see paceOf in logic.js).
 * @typedef {{ session: Session, askRir?: boolean, steps?: Record<string, number>, pace?: number,
 *   tickedAt?: string, notes?: Record<string, string> }} Active `notes`: typed, maybe not in the stored plan yet
 */

/**
 * @typedef {object} HistoryEntry The done work sets of one exercise in one session (see getHistory).
 * @property {string} sessionId
 * @property {string} startedAt
 * @property {number} plannedSets
 * @property {DoneValues[]} sets
 */

// ---------- Muscles ----------

/** @typedef {{ primary: string[], secondary: string[] }} MuscleChoice Names from MUSCLES in muscles.js. */
/** @typedef {Record<string, MuscleChoice>} Muscles The user's own choice per exercise id. */

// ---------- Evaluation ----------

/** @typedef {'e1rm' | 'weight' | 'volume' | 'reps' | 'seconds' | 'total' | 'minutes' | 'level'} StatMetric */

/**
 * @typedef {WorkoutSet & { load: number | null, e1rm: number | null, signed: number }} EvaluatedSet
 * `load` is the weight really moved, `signed` the weight with assistance counting as negative.
 */

/**
 * @typedef {object} Point One exercise in one session.
 * @property {string} sessionId
 * @property {string} startedAt
 * @property {string} exerciseName
 * @property {LoadType} loadType
 * @property {Metric} metric
 * @property {{ value: number | null, own?: boolean } | null} bodyweight null for external weights
 * @property {EvaluatedSet[]} sets
 * @property {EvaluatedSet} best
 * @property {Partial<Record<StatMetric, number | null>>} values
 * @property {StatMetric[]} [records] metrics with a new best in this session
 */

/**
 * @typedef {object} Stats One exercise over all sessions (see exerciseStats). Shared and cached: do not change.
 * @property {string} id
 * @property {string} name
 * @property {LoadType} loadType
 * @property {Metric} metric
 * @property {number} bodyweightShare
 * @property {StatMetric[]} metrics the first one drives trends
 * @property {Point[]} points oldest first
 * @property {Partial<Record<StatMetric, { value: number, startedAt: string }>>} records
 * @property {{ percent: number, direction: number } | null} trend
 * @property {boolean} stagnating
 */

// ---------- Interface ----------

/**
 * @typedef {object} View What the back gesture moves between (see nav.js).
 * @property {'training' | 'stats' | 'history' | 'data'} tab
 * @property {string | null} historyId
 * @property {string | null} statsId
 * @property {boolean} [editor]
 * @property {string | null} [editRoutine]
 * @property {string | null} [editExercise]
 * @property {string | null} [editSlot] "block.slot"
 */

/** @typedef {{ b: number, s: number, i: number }} SetPosition block, slot and set of the running workout */

/**
 * @typedef {object} Ui What is shown, never saved. See freshUi in app.js.
 * @property {string | null} routineId
 * @property {string | null} bodyweight text typed on the start page
 * @property {number | null} minutes time for today, chosen on the start page; null: no limit
 * @property {Record<string, boolean>} force exercises put in or left out by hand today, by id
 * @property {SetPosition | null} open
 * @property {SetPosition | null} next
 * @property {Session['blocks'][number] | null} shown finished block of the workout opened by hand
 * @property {Map<SessionSlot, Map<string, Entry>>} entries entries of alternatives switched away from
 * @property {string | null} historyId
 * @property {string | null} editing "block.slot.set" in the history
 * @property {string | null} statsId
 * @property {StatMetric | null} statsMetric
 * @property {string | null} statsPoint
 * @property {'exercises' | 'muscles'} statsPart
 * @property {number | null} musclePeriod days, null: everything
 * @property {boolean} muscleDetails
 * @property {boolean} muscleEdit
 * @property {string | null} muscle
 * @property {boolean} editor
 * @property {string | null} editRoutine
 * @property {string | null} editExercise
 * @property {string | null} editSlot
 * @property {{ key: string, text: string | null, error?: string | null } | null} draft
 * @property {boolean} editorAll
 * @property {boolean} editorMore
 */

/**
 * @typedef {object} State
 * @property {Plan | null} plan
 * @property {Session[]} sessions finished ones, newest first. Replaced on every change, never changed in place.
 * @property {Active | null} active
 * @property {Muscles} muscles
 * @property {string | null} lastBackup ISO time
 * @property {string | null} backupSnoozedUntil ISO time
 * @property {Ai} ai
 * @property {AiJobs} aiJobs
 * @property {View['tab']} tab
 * @property {ServiceWorker | null} updateWaiting
 * @property {Ui} ui
 */

/**
 * @typedef {object} App What app.js hands to the views.
 * @property {State} state
 * @property {ReturnType<typeof import('./nav.js').createNav>} nav
 * @property {(id: string) => Exercise | null} exercise from the plan, or rebuilt from the history
 * @property {(options?: { top?: boolean }) => void} render
 * @property {() => void} persist saves the running workout
 * @property {(session: Session) => Promise<void>} startWorkout
 * @property {(session: Session) => Promise<void>} finishWorkout
 * @property {() => Promise<void>} discardWorkout
 * @property {(session: Session) => void} saveSession after changing a finished session
 * @property {(sessions: Session[]) => Promise<number | null>} addSessions
 * @property {(id: string) => Promise<void>} deleteSession
 * @property {() => Promise<boolean>} deleteAllSessions
 * @property {(plan: Plan) => Promise<boolean>} savePlan
 * @property {(exerciseId: string, note: string) => void} setNote a note typed in the running workout
 * @property {() => void} saveNotes writes the plan if setNote has changed it
 * @property {(exerciseId: string, choice: MuscleChoice | null) => void} saveMuscles
 * @property {() => void} backedUp
 * @property {() => void} snoozeBackup
 * @property {(ai: Ai) => void} saveAi
 * @property {(tested: boolean) => void} keyTested
 * @property {() => void} saveAiJobs writes state.aiJobs
 * @property {(data: { plan: Plan | null, sessions: Session[], active: Active | null, muscles?: Muscles }) => Promise<boolean>} replaceAll
 * @property {() => void} installUpdate
 */

export {};
