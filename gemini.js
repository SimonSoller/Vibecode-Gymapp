// Requests to Google's Gemini API with the user's own key: which free models, one answer of three points and at
// most one change of the plan. The key goes only into its header, never into the address or an error text.
// Google queues free requests for minutes, so an answer is asked for in the background (Interactions API) and
// fetched later. When to ask is in ui/ai.js. No DOM; `fetch` can be passed in.
//
// Never send the header Api-Revision of Google's examples: its CORS preflight refuses it (403). The shape of an
// answer is therefore not fixed, and both known ones are read.

export const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const TIMEOUT_MS = 30000; // for a request that only asks or drops
const START_TIMEOUT_MS = 60000; // the free queue may already hold what is being started
const GENERATE_TIMEOUT_MS = 170000; // for an answer that is waited for: Google takes that long
const MAX_MODELS = 2; // the standard and one to stand in
const MAX_POINT = 400;
export const POINTS = ['strong', 'watch', 'next'];
// Free models whose names follow no rule, best first. Google does not say which models are free: this list
// is to be updated by hand (as of December 2026). Flash-Lite is never used: its texts are too poor.
const KNOWN = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-flash-latest'];

const TEXTS = {
  key: 'Google lehnt den Schlüssel ab. Prüfe ihn in den Einstellungen.',
  region: 'Google bietet die kostenlose Stufe für dieses Konto oder Land nicht an.',
  offline: 'Keine Verbindung zu Google.',
  quota: 'Das kostenlose Kontingent ist gerade aufgebraucht. Versuch es später noch einmal.',
  model: 'Für diesen Schlüssel bietet Google kein passendes kostenloses Modell an.',
  overloaded: 'Google ist gerade überlastet. Versuch es in ein paar Minuten noch einmal.',
  timeout: 'Google hat zu lange gebraucht. Versuch es später noch einmal.',
  busy: 'Google antwortet gerade nicht. Versuch es später noch einmal.',
  aborted: 'Abgebrochen.',
};

export class GeminiError extends Error {
  /** @param {keyof typeof TEXTS} kind */
  constructor(kind) {
    super(TEXTS[kind]);
    this.kind = kind;
  }
}

/**
 * Why one request to a model brought nothing: `kind` for what to do about it, `result` in our own words, with
 * Google's status number or code word.
 * `lost`: it may have gone through, but its answer cannot be had.
 * @typedef {{ kind: 'overloaded' | 'quota' | 'lost' | 'busy', result: string }} Failure
 */

export const LOST = { kind: 'lost', result: 'keine Antwort' };
const RESULTS = {
  overloaded: 'überlastet', quota: 'Tageskontingent aufgebraucht', lost: LOST.result, busy: 'Antwort unbrauchbar',
};
// Of what Google says only a status number or a code word is passed on, never its messages.
function failure(kind, code, result = RESULTS[kind]) {
  const said = typeof code === 'number' || /^[a-z_]{1,40}$/i.test(code ?? '') ? ` (${String(code).toLowerCase()})` : '';
  return { kind, result: result + said };
}

/** The one error to report for several failures: the one that helps most to say. @param {string[]} kinds */
export function failureError(kinds) {
  const kind = [['overloaded', 'overloaded'], ['lost', 'timeout'], ['quota', 'quota']]
    .find(([failure]) => kinds.includes(failure))?.[1];
  return new GeminiError(kind ?? 'busy');
}

/** Anything else would make fetch throw, with the key in its message. */
export const isKey = (key) => /^[\x21-\x7e]+$/.test(key);

// Higher versions first, part by part: 3.10 is newer than 3.9.
function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return y[0] - x[0] || (y[1] ?? 0) - (x[1] ?? 0);
}

// [group, version] of a model worth trying, else null. Exact names only: previews, Flash-Lite and the variants
// for images, speech and so on are not meant, and paid models never.
function rank(id) {
  const flash = id.match(/^gemini-(\d+(?:\.\d+)?)-flash$/)?.[1];
  // The Flash line has always been free.
  if (flash) return [newer(flash, '4') < 0 ? 0 : 2, flash];
  return KNOWN.includes(id) ? [1, String(KNOWN.length - KNOWN.indexOf(id))] : null;
}

/**
 * The models to try, best first, as {id, name}.
 * @param {unknown} models the list of GET /models
 */
export function rankModels(models) {
  if (!Array.isArray(models)) return [];
  const found = new Map();
  for (const model of models) {
    const { name, displayName, supportedGenerationMethods: methods } = model ?? {};
    if (typeof name !== 'string' || !name.startsWith('models/')) continue;
    if (!Array.isArray(methods) || !methods.includes('generateContent')) continue;
    const id = name.slice('models/'.length);
    const place = rank(id);
    if (!place) continue;
    const shown = typeof displayName === 'string' ? displayName.trim().slice(0, 100) : '';
    found.set(id, { id, name: shown || id, place });
  }
  return [...found.values()]
    .sort(({ place: [a, x] }, { place: [b, y] }) => a - b || newer(x, y))
    .map(({ id, name }) => ({ id, name }));
}

// One point as plain text of a sane length.
function tidy(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().replace(/^[-•] /, '');
  if (text.length <= MAX_POINT) return text;
  const cut = text.slice(0, MAX_POINT);
  const end = cut.lastIndexOf(' ');
  return `${cut.slice(0, end > 0 ? end : MAX_POINT - 1)}…`;
}

/** The three points in the text of an answer, with `change` still unchecked, or null without them. */
export function parsePoints(text) {
  const json = parseJson(String(text).trim().replace(/^```(?:json)?|```$/gi, '')); // some put it in a fence
  const points = Object.fromEntries(POINTS.map((key) => [key, tidy(json?.[key])]));
  if (!POINTS.every((key) => points[key])) return null;
  return json.change?.kind && json.change.kind !== 'none' ? { ...points, change: json.change } : points;
}

const list = (value) => (Array.isArray(value) ? value : []);
const texts = (parts) => list(parts).filter((part) => !part?.thought && typeof part?.text === 'string')
  .map((part) => part.text).join('');

/** The text of a finished interaction, as `steps` of the model's output or in the older `outputs`. */
export function interactionText(interaction) {
  const steps = list(interaction?.steps).filter((step) => step?.type === 'model_output');
  const parts = steps.length ? steps.flatMap((step) => list(step.content)) : list(interaction?.outputs);
  return texts(parts.filter((part) => part?.type === 'text'));
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// One request. Throws if nothing came back; AbortSignal.timeout is newer than the oldest iOS of the app.
async function send(key, path, { fetch = (...args) => globalThis.fetch(...args), signal, timeout = TIMEOUT_MS,
  method = 'GET', body, keepalive = false } = {}) {
  if (!isKey(key)) throw new GeminiError('key');
  if (signal?.aborted) throw new GeminiError('aborted');
  const controller = new AbortController();
  let late = false;
  const timer = setTimeout(() => { late = true; controller.abort(); }, timeout);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const headers = { 'x-goog-api-key': key, ...(body && { 'content-type': 'application/json' }) };
  try {
    const response = await fetch(BASE + path, {
      method, headers, body: body && JSON.stringify(body), signal: controller.signal, ...(keepalive && { keepalive }),
    });
    return { ok: response.ok, status: response.status, body: parseJson(await response.text()) };
  } catch {
    // The message of fetch is dropped: it could quote what was sent.
    throw new GeminiError(signal?.aborted ? 'aborted' : late ? 'timeout' : 'offline');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// What no other model can help with.
function refusal({ status, body }) {
  const details = body?.error?.details;
  if (status === 401 || status === 403 || body?.error?.code === 'authentication'
    || (Array.isArray(details) && details.some((d) => d?.reason === 'API_KEY_INVALID'))) return new GeminiError('key');
  if (status === 400 && (body?.error?.status === 'FAILED_PRECONDITION' || body?.error?.code === 'failed_precondition')) {
    return new GeminiError('region');
  }
  return null;
}

// Of an HTTP status that is not fatal.
const failureOf = (status) => {
  if (status >= 500) return failure('overloaded', status);
  return status === 429 ? failure('quota', status) : failure('busy', status, 'abgelehnt');
};

/**
 * The models to ask, the standard first, as {id, name}.
 * @returns {Promise<{ id: string, name: string }[]>}
 */
export async function listModels(key, options) {
  const answer = await send(key, '/models?pageSize=1000', options);
  if (!answer.ok) {
    const fatal = refusal(answer);
    if (fatal) throw fatal;
    const { kind, result } = failureOf(answer.status);
    throw Object.assign(failureError([kind]), { result });
  }
  if (!Array.isArray(answer.body?.models)) throw new GeminiError('busy');
  const models = rankModels(answer.body.models).slice(0, MAX_MODELS);
  if (!models.length) throw new GeminiError('model');
  return models;
}

const object = (properties, required) => ({ type: 'object', properties, required });
const STRING = { type: 'string' };
const INTEGER = { type: 'integer' };
const CHANGE = object(
  { kind: { type: 'string', enum: ['none', 'sets', 'rest', 'range'] }, exercise: INTEGER, value: INTEGER, to: INTEGER },
  ['kind'],
);
const SCHEMA = object({ strong: STRING, watch: STRING, next: STRING, change: CHANGE }, [...POINTS, 'change']);

// generateContent wants the same schema with its type names in capitals.
const capitals = (schema) => ({
  ...schema,
  type: schema.type.toUpperCase(),
  ...(schema.properties && {
    properties: Object.fromEntries(Object.entries(schema.properties).map(([name, value]) => [name, capitals(value)])),
  }),
});

/**
 * Starts an answer in the background: {id} to ask for it later, {failure} (LOST: no answer in time), or
 * {fallback} with the status that says it cannot be done so and generateAnswer is to be asked.
 * @returns {Promise<{ id?: string, failure?: Failure, fallback?: number }>}
 */
export async function startAnswer(key, model, prompt, options) {
  let answer;
  try {
    answer = await send(key, '/interactions', {
      timeout: START_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: {
        model,
        input: prompt,
        background: true,
        response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMA },
        generation_config: { thinking_level: 'low', max_output_tokens: 32768 },
      },
    });
  } catch (error) {
    if (error.kind === 'timeout') return { failure: LOST };
    throw error;
  }
  if (!answer.ok) {
    const fatal = refusal(answer);
    if (fatal) throw fatal;
    return [400, 404, 405, 501].includes(answer.status)
      ? { fallback: answer.status } : { failure: failureOf(answer.status) };
  }
  const id = answer.body?.id;
  return isId(id) ? { id } : { fallback: answer.status };
}

// It goes into an address: nothing that could lead elsewhere.
const isId = (id) => typeof id === 'string' && /^(?!\.+$)[\w.=-]{1,1000}$/.test(id);
const address = (id) => {
  if (!isId(id)) throw new GeminiError('busy');
  return `/interactions/${id}`;
};

// Why an interaction ended without an answer, from its `status` and `errors`.
function reason(status, errors) {
  const said = list(errors).map((e) => `${e?.code} ${e?.message}`).join(' ').toLowerCase();
  const code = list(errors).map((e) => e?.code).find((c) => /^[a-z_]{1,40}$/i.test(c ?? '')) ?? status;
  if (/resource_exhausted|quota|rate.?limit|too.many.requests|\b429\b/.test(said)) return failure('quota', code);
  const passing = /unavailable|deadline|internal|api_error|overloaded|\b50[0-9]\b/.test(said);
  return failure(passing ? 'overloaded' : 'busy', code);
}

/**
 * Where an answer started by startAnswer stands. A status that cannot be had now counts as waiting.
 * @returns {Promise<{ waiting?: true, points?: object, failure?: Failure }>}
 */
export async function checkAnswer(key, id, options) {
  let answer;
  try {
    answer = await send(key, address(id), options);
  } catch (error) {
    if (error.kind === 'timeout') return { waiting: true };
    throw error;
  }
  if (!answer.ok) {
    const fatal = refusal(answer);
    if (fatal) throw fatal;
    if (answer.status === 404) return { failure: failure('lost', 404) };
    return answer.status === 429 || answer.status >= 500
      ? { waiting: true } : { failure: failureOf(answer.status) };
  }
  const status = String(answer.body?.status).toLowerCase();
  if (status === 'in_progress' || status === 'queued') return { waiting: true };
  if (status !== 'completed') return { failure: reason(status, answer.body?.errors) };
  const points = parsePoints(interactionText(answer.body));
  return points ? { points } : { failure: failure('busy', status) };
}

/** Takes an interaction off Google, cancelling it first if it still runs. As good as it goes: errors are ignored. */
export async function dropAnswer(key, id, running, options) {
  const quietly = (path, method) => send(key, path, { ...options, method }).catch(() => {});
  if (!isId(id)) return;
  if (running) await quietly(`${address(id)}/cancel`, 'POST');
  await quietly(address(id), 'DELETE');
}

const request = (prompt, thinking) => ({
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  generationConfig: {
    responseMimeType: 'application/json',
    responseSchema: capitals(SCHEMA),
    // Left to themselves these models think far longer than anyone waits. Older ones refuse the field.
    ...(thinking && { thinkingConfig: { thinkingLevel: 'LOW' } }),
    maxOutputTokens: 32768, // only a safety limit: thinking counts towards it
  },
});

/**
 * Asks and waits, for a model that takes no background request: {points} or {failure}.
 * @returns {Promise<{ points?: object, failure?: Failure }>}
 */
export async function generateAnswer(key, model, prompt, options, thinking = true) {
  let answer;
  try {
    answer = await send(key, `/models/${model}:generateContent`,
      { timeout: GENERATE_TIMEOUT_MS, ...options, method: 'POST', body: request(prompt, thinking) });
  } catch (error) {
    if (error.kind === 'timeout') return { failure: LOST };
    throw error;
  }
  if (!answer.ok) {
    const fatal = refusal(answer);
    if (fatal) throw fatal;
    if (answer.status === 400 && thinking) return generateAnswer(key, model, prompt, options, false);
    return { failure: failureOf(answer.status) };
  }
  const candidate = answer.body?.candidates?.[0];
  const points = parsePoints(texts(candidate?.content?.parts));
  return points ? { points } : { failure: failure('busy', candidate?.finishReason) };
}
