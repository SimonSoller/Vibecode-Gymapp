// Requests to Google's Gemini API with the user's own key: the free models, one answer of three points and at
// most one change of the plan. The key goes only into its header, never into the address or an error text. No DOM; `fetch` can be passed in.

export const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const TIMEOUT_MS = 45000;
const MAX_MODELS = 4; // to try for one answer
const MAX_POINT = 400;
export const POINTS = ['strong', 'watch', 'next'];
// Free models whose names follow no rule, best first. Google does not say which models are free: this list
// is to be updated by hand (as of December 2026).
const KNOWN = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-flash-latest'];

const BUSY = 'Google antwortet gerade nicht. Versuch es später noch einmal.';
const TEXTS = {
  key: 'Google lehnt den Schlüssel ab. Prüfe ihn in den Einstellungen.',
  region: 'Google bietet die kostenlose Stufe für dieses Konto oder Land nicht an.',
  offline: 'Keine Verbindung zu Google.',
  quota: 'Das kostenlose Kontingent ist gerade aufgebraucht. Versuch es später noch einmal.',
  model: 'Für diesen Schlüssel bietet Google kein passendes kostenloses Modell an.',
  timeout: BUSY,
  busy: BUSY,
  aborted: 'Abgebrochen.',
};

export class GeminiError extends Error {
  /** @param {keyof typeof TEXTS} kind */
  constructor(kind) {
    super(TEXTS[kind]);
    this.kind = kind;
  }
}

/** Anything else would make fetch throw, with the key in its message. */
export const isKey = (key) => /^[\x21-\x7e]+$/.test(key);

// Higher versions first, part by part: 3.10 is newer than 3.9.
function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return y[0] - x[0] || (y[1] ?? 0) - (x[1] ?? 0);
}

// [group, version] of a model worth trying, else null. Exact names only: previews and the variants for images,
// speech and so on are not meant, and paid models never.
function rank(id) {
  const flash = id.match(/^gemini-(\d+(?:\.\d+)?)-flash$/)?.[1];
  // The Flash line has always been free.
  if (flash) return [newer(flash, '4') < 0 ? 0 : 2, flash];
  if (KNOWN.includes(id)) return [1, String(KNOWN.length - KNOWN.indexOf(id))];
  if (id === 'gemini-flash-lite-latest') return [3, '0'];
  const lite = id.match(/^gemini-(\d+(?:\.\d+)?)-flash-lite$/)?.[1];
  return lite ? [4, lite] : null;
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

/** The three points of an answer of generateContent, with `change` still unchecked, or null without them. */
export function parseSummary(answer) {
  try {
    const text = answer.candidates[0].content.parts
      .filter((part) => !part.thought && typeof part.text === 'string').map((part) => part.text).join('');
    const json = JSON.parse(text);
    const points = Object.fromEntries(POINTS.map((key) => [key, tidy(json[key])]));
    if (!POINTS.every((key) => points[key])) return null;
    return json.change?.kind && json.change.kind !== 'none' ? { ...points, change: json.change } : points;
  } catch {
    return null;
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// One request. Throws if nothing came back; AbortSignal.timeout is newer than the oldest iOS of the app.
async function send(path, init, { fetch, timeout, signal }) {
  if (signal?.aborted) throw new GeminiError('aborted');
  const controller = new AbortController();
  let late = false;
  const timer = setTimeout(() => { late = true; controller.abort(); }, timeout);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  try {
    const response = await fetch(BASE + path, { ...init, signal: controller.signal });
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
  if (status === 401 || status === 403
    || (Array.isArray(details) && details.some((d) => d?.reason === 'API_KEY_INVALID'))) return new GeminiError('key');
  if (status === 400 && body?.error?.status === 'FAILED_PRECONDITION') return new GeminiError('region');
  return null;
}

const STRING = { type: 'STRING' };
const INTEGER = { type: 'INTEGER' };
const CHANGE = {
  type: 'OBJECT',
  properties: { kind: { type: 'STRING', enum: ['none', 'sets', 'rest', 'range'] }, exercise: INTEGER, value: INTEGER, to: INTEGER },
  required: ['kind'],
};
const request = (prompt) => ({
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  generationConfig: {
    responseMimeType: 'application/json',
    responseSchema: {
      type: 'OBJECT',
      properties: { strong: STRING, watch: STRING, next: STRING, change: CHANGE },
      required: [...POINTS, 'change'],
    },
    maxOutputTokens: 8192,
  },
});

/**
 * Asks the best free model, and the next ones if it fails. Throws a GeminiError with a German message.
 * @returns {Promise<{ strong: string, watch: string, next: string, model: string, change?: object }>}
 */
export async function askGemini(key, prompt,
  { fetch = (...args) => globalThis.fetch(...args), timeout = TIMEOUT_MS, signal } = {}) {
  if (!isKey(key)) throw new GeminiError('key');
  const options = { fetch, timeout, signal };
  const headers = { 'x-goog-api-key': key };
  const list = await send('/models?pageSize=1000', { headers }, options);
  if (!list.ok) throw refusal(list) ?? new GeminiError(list.status === 429 ? 'quota' : 'busy');
  if (!Array.isArray(list.body?.models)) throw new GeminiError('busy');
  const models = rankModels(list.body.models).slice(0, MAX_MODELS);
  if (!models.length) throw new GeminiError('model');

  const body = JSON.stringify(request(prompt));
  const failures = [];
  for (const { id, name } of models) {
    let answer;
    try {
      answer = await send(`/models/${id}:generateContent`,
        { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body }, options);
    } catch (error) {
      if (error.kind !== 'timeout') throw error;
      failures.push('timeout');
      continue;
    }
    if (answer.ok) {
      const points = parseSummary(answer.body);
      if (points) return { ...points, model: name };
    } else {
      const fatal = refusal(answer);
      if (fatal) throw fatal;
    }
    // 429 without any free quota („limit: 0“) is how a model that is only paid shows itself.
    failures.push(answer.status === 429 ? 'quota' : 'busy');
  }
  const all = (kind) => failures.every((f) => f === kind);
  throw new GeminiError(all('quota') ? 'quota' : all('timeout') ? 'timeout' : 'busy');
}
