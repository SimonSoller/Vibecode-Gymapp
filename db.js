// IndexedDB persistence. All operations run one at a time in call order, so a
// late saveActive can never overtake finishActive or replaceAll.

import { newestFirst } from './sessions.js';

const DB_NAME = 'workout-tracker';
const DB_VERSION = 1;

let connection = null; // Promise<IDBDatabase>, null when it has to be (re)opened
let queue = Promise.resolve();

function open() {
  if (connection) return connection;
  const opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      switch (event.oldVersion) {
        case 0:
          db.createObjectStore('kv');
          db.createObjectStore('sessions', { keyPath: 'id' });
        // future migrations: add cases below and fall through
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const forget = () => { if (connection === opening) connection = null; };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      resolve(db);
    };
    request.onerror = () => {
      if (connection === opening) connection = null;
      reject(request.error);
    };
  });
  connection = opening;
  return opening;
}

// One transaction. `work` issues the requests and may return a function that
// yields the result once the transaction has completed.
async function transact(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => resolve(result?.());
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    try {
      result = work(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

// iOS may kill the connection without notice: reopen and retry once.
// Every operation here is idempotent, so repeating it is safe.
function run(stores, mode, work) {
  const task = queue.then(async () => {
    try {
      return await transact(stores, mode, work);
    } catch (error) {
      if (error?.name !== 'InvalidStateError' && error?.name !== 'UnknownError') throw error;
      connection?.then((db) => db.close(), () => {});
      connection = null;
      return transact(stores, mode, work);
    }
  });
  queue = task.catch(() => {});
  return task;
}

const readKey = (key) => run('kv', 'readonly', (tx) => {
  const request = tx.objectStore('kv').get(key);
  return () => request.result ?? null;
});

// Values are copied at call time; later changes by the caller are not written.
async function writeKey(key, value) {
  const copy = structuredClone(value);
  await run('kv', 'readwrite', (tx) => { tx.objectStore('kv').put(copy, key); });
}

export const getPlan = () => readKey('plan');
export const savePlan = (plan) => writeKey('plan', plan);
export const getActive = () => readKey('active');
export const saveActive = (active) => writeKey('active', active);

// Set once the notes of the trainings are in the plan (see takeNotes).
export const getNotesTaken = () => readKey('notesTaken');
export const saveNotesTaken = () => writeKey('notesTaken', true);

export const getMuscles = () => readKey('muscles');
export const saveMuscles = (muscles) => writeKey('muscles', muscles);

// About this device only, so none of these is part of a backup.
export const getLastBackup = () => readKey('lastBackup');
export const saveLastBackup = (iso) => writeKey('lastBackup', iso);
export const getBackupSnooze = () => readKey('backupSnoozedUntil');
export const saveBackupSnooze = (iso) => writeKey('backupSnoozedUntil', iso);
// Trainings the last backup lacks although their end is before it (see backupDue).
export const getNotBackedUp = () => readKey('notBackedUp');
export const saveNotBackedUp = (ids) => writeKey('notBackedUp', ids);
// The switch of the AI summary and the user's key for it.
export const getAi = () => readKey('ai');
export const saveAi = (ai) => writeKey('ai', ai);
// What is under way with Google for it.
export const getAiJobs = () => readKey('aiJobs');
export const saveAiJobs = (jobs) => writeKey('aiJobs', jobs);

export async function clearActive() {
  await run('kv', 'readwrite', (tx) => { tx.objectStore('kv').delete('active'); });
}

export const getSessions = () => run('sessions', 'readonly', (tx) => {
  const request = tx.objectStore('sessions').getAll();
  return () => request.result.sort(newestFirst);
});

export async function saveSession(session) {
  const copy = structuredClone(session);
  await run('sessions', 'readwrite', (tx) => { tx.objectStore('sessions').put(copy); });
}

export async function addSessions(sessions) {
  const copy = structuredClone(sessions);
  await run('sessions', 'readwrite', (tx) => {
    for (const session of copy) tx.objectStore('sessions').put(session);
  });
}

export async function deleteSession(id) {
  await run('sessions', 'readwrite', (tx) => { tx.objectStore('sessions').delete(id); });
}

export async function clearSessions() {
  await run('sessions', 'readwrite', (tx) => { tx.objectStore('sessions').clear(); });
}

export async function finishActive(session) {
  const copy = structuredClone(session);
  await run(['kv', 'sessions'], 'readwrite', (tx) => {
    tx.objectStore('sessions').put(copy);
    tx.objectStore('kv').delete('active');
  });
}

export async function replaceAll(data) {
  const { plan, sessions, active, muscles } = structuredClone(data);
  await run(['kv', 'sessions'], 'readwrite', (tx) => {
    const kv = tx.objectStore('kv');
    const store = tx.objectStore('sessions');
    const keep = (key) => {
      const kept = kv.get(key);
      kept.onsuccess = () => { if (kept.result) kv.put(kept.result, key); };
    };
    // Data without a muscle choice (an older backup) keeps the current one despite the clear.
    if (!muscles) keep('muscles');
    keep('ai'); // belongs to this device, no file has it
    kv.clear();
    store.clear();
    kv.put(true, 'notesTaken'); // what is restored has been through validateBackup
    if (muscles) kv.put(muscles, 'muscles');
    if (plan) kv.put(plan, 'plan');
    if (active) kv.put(active, 'active');
    for (const session of sessions) store.put(session);
  });
}

export async function requestPersistence() {
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return false;
  }
}
