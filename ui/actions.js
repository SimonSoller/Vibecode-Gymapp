// What a tap can start from more than one view: importing, creating and handing out plans and backups.
import { backupFilename, createBackup, planToJson, validatePlan } from '../formats.js';
import { createPlan } from '../plan.js';
import { dialog, h, showError, toast } from './dom.js';
import { pickExercise } from './picker.js';
import { shareFile } from './share.js';

/** @typedef {import('../types.js').App} App */

const MAX_FILE_BYTES = 20 * 1024 * 1024;

// Must be called directly from a tap, otherwise iOS does not open the file picker.
export function pickFile(accept, onText) {
  document.getElementById('file-input')?.remove();
  const input = h('input', { type: 'file', id: 'file-input', class: 'sr-only', accept, tabindex: '-1', 'aria-hidden': 'true' });
  input.onchange = async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('Datei ist zu groß');
      await onText(await file.text());
    } catch (error) {
      showError('Die Datei konnte nicht verarbeitet werden.', error);
    }
  };
  document.body.append(input);
  input.click();
}

export function parseJson(text) {
  try {
    return { value: JSON.parse(text.replace(/^\uFEFF/, '')) };
  } catch {
    return null;
  }
}

export const reportErrors = (title, errors) => dialog({
  title,
  items: errors.length > 20 ? [...errors.slice(0, 20), `und ${errors.length - 20} weitere`] : errors,
  cancel: null,
});

async function applyPlan(app, raw) {
  const result = validatePlan(raw);
  if (!result.ok) {
    await reportErrors('Plan nicht importiert', result.errors);
    return;
  }
  if (app.state.active) {
    showError('Während eines Trainings kann kein Plan importiert werden.');
    return;
  }
  if (app.state.plan) {
    const yes = await dialog({
      title: 'Plan ersetzen?',
      text: `„${app.state.plan.name}“ wird durch „${result.plan.name}“ ersetzt, eigene Änderungen daran gehen verloren. `
        + 'Dein Verlauf bleibt erhalten.',
      ok: 'Ersetzen',
    });
    if (!yes) return;
  }
  app.state.ui.routineId = null; // the routine trained last is preselected again
  if (await app.savePlan(result.plan)) toast(`Plan „${result.plan.name}“ geladen`);
}

/** @param {App} app */
export function importPlan(app) {
  pickFile('.json,application/json', async (text) => {
    const json = parseJson(text);
    if (!json) await reportErrors('Plan nicht importiert', ['Die Datei ist kein gültiges JSON.']);
    else await applyPlan(app, json.value);
  });
}

/** @param {App} app */
export async function loadDemoPlan(app) {
  try {
    const response = await fetch('demo-plan.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await applyPlan(app, await response.json());
  } catch (error) {
    showError('Der Demo-Plan konnte nicht geladen werden.', error);
  }
}

// Built from memory without awaiting anything, so the share sheet still counts as user initiated.
async function createBackupFile(app) {
  const { plan, sessions, active, muscles } = app.state;
  const backup = createBackup({ plan, sessions, active, muscles }, new Date().toISOString());
  const result = await shareFile(backupFilename(new Date()), JSON.stringify(backup, null, 2), 'application/json');
  if (result === 'cancelled') return;
  app.backedUp();
  if (result === 'downloaded') toast('Sicherung heruntergeladen');
}

/** Must be called directly from a tap. */
export const backUp = (app) => createBackupFile(app).catch((e) => showError('Sicherung fehlgeschlagen.', e));

/** Must be called directly from a tap. */
export async function sharePlan(app) {
  const result = await shareFile('plan.json', planToJson(app.state.plan), 'application/json');
  if (result === 'downloaded') toast('Plan heruntergeladen');
}

/**
 * Starts a plan with one chosen exercise and opens the editor. Must be called from a tap.
 * @param {App} app
 */
export async function createOwnPlan(app) {
  const exercise = await pickExercise(app, { title: 'Erste Übung' });
  if (!exercise || app.state.plan || app.state.active) return;
  const plan = createPlan(exercise);
  if (plan && await app.savePlan(plan)) app.nav.open({ tab: 'data', editor: true });
}
