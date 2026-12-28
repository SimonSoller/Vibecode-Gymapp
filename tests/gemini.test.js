import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE, checkAnswer, dropAnswer, failureError, GeminiError, generateAnswer, interactionText, isKey, listModels,
  parsePoints, rankModels, startAnswer,
} from '../gemini.js';

const model = (id, methods = ['generateContent', 'countTokens']) =>
  ({ name: `models/${id}`, displayName: id.toUpperCase(), supportedGenerationMethods: methods });
const ids = (list) => rankModels(list).map((m) => m.id);

test('rankModels: the free models only, best first', () => {
  const listed = [
    'gemini-2.5-flash-lite', 'gemini-3.9-flash', 'gemini-3.10-flash', 'gemini-flash-latest', 'gemini-4-flash',
    'gemini-5-flash', 'gemini-4.5-flash', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-flash-lite-latest',
    'gemini-3.1-flash-lite',
    // never
    'gemini-4-carbon', 'gemini-neon', 'gemini-3-pro', 'gemini-5-pro', 'gemini-5-flash-preview', 'gemini-3-flash-image',
    'gemini-3-flash-tts', 'gemini-3-flash-live', 'gemini-3-flash-001', 'gemma-4-flash', 'text-embedding-004',
  ].map((id) => model(id));
  assert.deepEqual(ids(listed), [
    'gemini-5-flash', 'gemini-4.5-flash', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-flash-latest',
    'gemini-4-flash', 'gemini-3.10-flash', 'gemini-3.9-flash',
  ]);

  assert.deepEqual(rankModels([model('gemini-9-flash', ['embedContent'])]), []);
  assert.deepEqual(rankModels([{ name: 'models/gemini-9-flash', supportedGenerationMethods: ['generateContent'] }]),
    [{ id: 'gemini-9-flash', name: 'gemini-9-flash' }]);
  for (const odd of [null, {}, 'x', [null, 7, { name: 3 }, { name: 'models/gemini-9-flash' }]]) assert.deepEqual(rankModels(odd), []);
});

const points = { strong: 'Gut.', watch: 'Nichts.', next: '40 kg × 9.' };
const JSON_TEXT = JSON.stringify(points);

test('parsePoints: tidies the three points and keeps a change unchecked', () => {
  assert.deepEqual(parsePoints(JSON_TEXT), points);
  assert.deepEqual(parsePoints(JSON.stringify({ strong: '- **Stark**\n  so', watch: '• a  b', next: 'c', more: 1 })),
    { strong: 'Stark so', watch: 'a b', next: 'c' });
  const change = { kind: 'rest', exercise: 1, value: 150 };
  assert.deepEqual(parsePoints(JSON.stringify({ ...points, change })), { ...points, change });
  for (const none of [null, 'x', {}, { kind: 'none' }]) {
    assert.deepEqual(parsePoints(JSON.stringify({ ...points, change: none })), points);
  }
  const long = parsePoints(JSON.stringify({ ...points, strong: 'Wort '.repeat(200) })).strong;
  assert.ok(long.length <= 400);
  assert.ok(long.endsWith('Wort…'));
  assert.equal(parsePoints(JSON.stringify({ ...points, strong: 'x'.repeat(900) })).strong.length, 400);
  for (const odd of ['', 'no json', 'null', '[]', JSON.stringify({ ...points, next: '  ' }), JSON.stringify({ ...points, watch: 4 })]) {
    assert.equal(parsePoints(odd), null, odd);
  }
});

const half = [JSON_TEXT.slice(0, 9), JSON_TEXT.slice(9)].map((text) => ({ type: 'text', text }));
const STEPS = { steps: [{ type: 'thought', content: [{ type: 'text', text: 'hm' }] }, { type: 'model_output', content: half }] };
const OUTPUTS = { outputs: [{ type: 'thought', summary: 'hm' }, ...half] };

test('interactionText: both shapes of an answer', () => {
  for (const shape of [STEPS, OUTPUTS]) assert.equal(interactionText(shape), JSON_TEXT);
  for (const odd of [null, {}, { steps: 'x' }, { steps: [null, { type: 'model_output' }] }, { outputs: [null] }]) {
    assert.equal(interactionText(odd), '');
  }
});

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
/** A fake fetch that answers the n-th call, noting every call. */
function google(...replies) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: init.body && JSON.parse(init.body) });
    const next = replies[Math.min(calls.length, replies.length) - 1];
    return typeof next === 'function' ? next(init) : reply(...next);
  };
  return { calls, fetch };
}
// The key only in its header, and never the header Google's CORS preflight refuses.
const clean = (calls) => {
  for (const { url, init } of calls) {
    assert.equal(init.headers['x-goog-api-key'], 'test-key');
    assert.doesNotMatch(url, /test-key/);
    assert.doesNotMatch(JSON.stringify([Object.keys(init.headers), init.body ?? '']), /api-revision|test-key/i);
  }
};
const hang = ({ signal }) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(new Error())));
const lost = () => { throw new TypeError('test-key is no header'); };
const kind = (promise, expected) => assert.rejects(promise, (error) => {
  assert.ok(error instanceof GeminiError);
  assert.equal(error.kind, expected, error.message);
  assert.doesNotMatch(error.message, /test-key/);
  return true;
});

test('listModels: the two best, never Flash-Lite', async () => {
  const names = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-flash-lite-latest', 'gemini-helium', 'gemini-3-flash'];
  const { calls, fetch } = google([200, { models: names.map((id) => model(id)) }]);
  assert.deepEqual(await listModels('test-key', { fetch }),
    [{ id: 'gemini-helium', name: 'GEMINI-HELIUM' }, { id: 'gemini-4-hydrogen', name: 'GEMINI-4-HYDROGEN' }]);
  assert.equal(calls[0].url, `${BASE}/models?pageSize=1000`);
  clean(calls);
  for (const [status, body, expected] of [
    [500, {}, 'overloaded'], [404, {}, 'busy'], [429, {}, 'quota'], [200, 'oops', 'busy'], [200, { models: 'x' }, 'busy'],
    [200, { models: [model('gemini-9-pro'), model('gemini-9-flash-lite')] }, 'model'],
  ]) await kind(listModels('test-key', { fetch: google([status, body]).fetch }), expected);
});

const start = (fetch, options) => startAnswer('test-key', 'gemini-helium', 'Frage', { fetch, ...options });

test('startAnswer: a background interaction, asked for little thinking and a schema', async () => {
  const { calls, fetch } = google([200, { id: 'v1_abc-DEF=', status: 'in_progress' }]);
  assert.deepEqual(await start(fetch), { id: 'v1_abc-DEF=' });
  const [{ url, init, body }] = calls;
  assert.deepEqual([url, init.method], [`${BASE}/interactions`, 'POST']);
  assert.deepEqual([body.model, body.input, body.background], ['gemini-helium', 'Frage', true]);
  assert.deepEqual(body.generation_config, { thinking_level: 'low', max_output_tokens: 32768 });
  assert.equal(body.response_format.mime_type, 'application/json');
  assert.equal(body.response_format.schema.type, 'object');
  assert.deepEqual(body.response_format.schema.required, ['strong', 'watch', 'next', 'change']);
  assert.equal(body.response_format.schema.properties.change.properties.value.type, 'integer');
  clean(calls);
});

test('startAnswer: refused, without a usable id, or not to be had', async () => {
  for (const status of [400, 404, 405, 501]) {
    assert.deepEqual(await start(google([status, {}]).fetch), { fallback: status });
  }
  for (const body of [{}, { id: '../models' }, { id: '..' }, { id: 'a/b' }, { id: 'a?key=1' }, 'oops']) {
    assert.deepEqual(await start(google([200, body]).fetch), { fallback: 200 }, JSON.stringify(body));
  }
  assert.deepEqual((await start(google([503, 'oops']).fetch)).failure, { kind: 'overloaded', result: 'überlastet (503)' });
  assert.equal((await start(google([429, {}]).fetch)).failure.result, 'Tageskontingent aufgebraucht (429)');
  assert.equal((await start(google([409, {}]).fetch)).failure.result, 'abgelehnt (409)');
  assert.equal((await start(google(hang).fetch, { timeout: 5 })).failure.kind, 'lost');
  await kind(start(google(lost).fetch), 'offline');
  await kind(start(google([403, {}]).fetch), 'key');
  await kind(start(google([400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }]).fetch), 'key');
  await kind(start(google([400, { error: { code: 'failed_precondition' } }]).fetch), 'region');
});

const check = (fetch) => checkAnswer('test-key', 'v1_abc', { fetch });

test('checkAnswer: waiting, done in both shapes, or failed', async () => {
  for (const status of ['in_progress', 'queued']) assert.deepEqual(await check(google([200, { status }]).fetch), { waiting: true });
  for (const shape of [STEPS, OUTPUTS]) {
    const { calls, fetch } = google([200, { status: 'completed', ...shape }]);
    assert.deepEqual(await check(fetch), { points });
    assert.equal(calls[0].url, `${BASE}/interactions/v1_abc`);
    clean(calls);
  }
  assert.deepEqual(await check(google([200, { status: 'IN_PROGRESS' }]).fetch), { waiting: true });
  const fenced = { status: 'COMPLETED', outputs: [{ type: 'text', text: '```json\n' + JSON_TEXT + '\n```' }] };
  assert.deepEqual(await check(google([200, fenced]).fetch), { points });
  for (const [body, said] of [
    [{ status: 'completed' }, ' (completed)'], [{ status: 'incomplete', ...STEPS }, ' (incomplete)'],
    [{ status: 'CANCELLED' }, ' (cancelled)'], ['oops', ' (undefined)'], [{ status: 'no, test-key' }, ''],
  ]) assert.equal((await check(google([200, body]).fetch)).failure.result, `Antwort unbrauchbar${said}`);
  const errors = [
    ['RESOURCE_EXHAUSTED', 'quota'], ['quota_exceeded', 'quota'], ['rate_limit_exceeded', 'quota'], ['too_many_requests', 'quota'],
    ['UNAVAILABLE', 'overloaded'], ['DEADLINE_EXCEEDED', 'overloaded'], ['INTERNAL', 'overloaded'],
    ['service_unavailable', 'overloaded'], ['api_error', 'overloaded'], ['safety', 'busy'],
  ];
  for (const [code, expected] of errors) {
    const body = { status: 'failed', errors: [{ code, message: 'test-key at https://example.invalid' }] };
    const { failure } = await check(google([200, body]).fetch);
    assert.equal(failure.kind, expected, code);
    assert.ok(failure.result.endsWith(` (${code.toLowerCase()})`), failure.result);
    assert.doesNotMatch(failure.result, /test-key|https/);
  }
});

test('checkAnswer: an answer that is gone, or cannot be asked for now', async () => {
  assert.equal((await check(google([404, {}]).fetch)).failure.kind, 'lost');
  assert.equal((await check(google([400, {}]).fetch)).failure.result, 'abgelehnt (400)');
  for (const status of [429, 500, 503]) assert.deepEqual(await check(google([status, {}]).fetch), { waiting: true });
  await kind(check(google(lost).fetch), 'offline');
  await kind(check(google([401, {}]).fetch), 'key');
  const none = google([200, {}]);
  await kind(checkAnswer('test-key', '../models', { fetch: none.fetch }), 'busy');
  assert.equal(none.calls.length, 0);
});

test('dropAnswer: cancels what runs, deletes, and never fails', async () => {
  const running = google([200, {}]);
  await dropAnswer('test-key', 'v1_abc', true, { fetch: running.fetch });
  assert.deepEqual(running.calls.map((c) => [c.init.method, c.url]),
    [['POST', `${BASE}/interactions/v1_abc/cancel`], ['DELETE', `${BASE}/interactions/v1_abc`]]);
  clean(running.calls);
  const done = google(lost);
  await dropAnswer('test-key', 'v1_abc', false, { fetch: done.fetch });
  assert.deepEqual(done.calls.map((c) => c.init.method), ['DELETE']);
  const none = google([200, {}]);
  await dropAnswer('test-key', '..', true, { fetch: none.fetch });
  assert.equal(none.calls.length, 0);
});

const generate = (fetch, options) => generateAnswer('test-key', 'gemini-helium', 'Frage', { fetch, ...options });
const answered = [200, { candidates: [{ content: { parts: [{ text: 'hm', thought: true }, { text: JSON_TEXT }] } }] }];

test('generateAnswer: the fallback that waits, without the thinking level if that is refused', async () => {
  const { calls, fetch } = google([400, {}], answered);
  assert.deepEqual(await generate(fetch), { points });
  assert.equal(calls[0].url, `${BASE}/models/gemini-helium:generateContent`);
  assert.deepEqual(calls[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.equal(calls[0].body.generationConfig.responseSchema.properties.change.type, 'OBJECT');
  assert.ok(!('thinkingConfig' in calls[1].body.generationConfig));
  clean(calls);
  assert.equal((await generate(google([400, {}]).fetch)).failure.result, 'abgelehnt (400)');
  assert.equal((await generate(google([503, {}]).fetch)).failure.kind, 'overloaded');
  assert.equal((await generate(google([429, {}]).fetch)).failure.kind, 'quota');
  assert.equal((await generate(google([200, {}]).fetch)).failure.kind, 'busy');
  assert.equal((await generate(google(hang).fetch, { timeout: 5 })).failure.kind, 'lost');
  await kind(generate(google(lost).fetch), 'offline');
  await kind(generate(google([403, {}]).fetch), 'key');
});

test('a request that is dropped ends as aborted', async () => {
  const controller = new AbortController();
  const dropped = google((init) => { controller.abort(); return Promise.reject(init.signal.reason); });
  await kind(generate(dropped.fetch, { signal: controller.signal }), 'aborted');
  await kind(generate(dropped.fetch, { signal: controller.signal }), 'aborted');
  assert.equal(dropped.calls.length, 1);
});

test('failureError: the failure that helps most', () => {
  for (const [kinds, expected] of [
    [['busy', 'quota', 'lost', 'overloaded'], 'overloaded'], [['quota', 'lost'], 'timeout'], [['busy', 'quota'], 'quota'],
    [['quota', 'quota'], 'quota'], [['busy'], 'busy'], [[], 'busy'],
  ]) assert.equal(failureError(kinds).kind, expected, `${kinds}`);
});

test('a key that no header takes is refused before any request', async () => {
  assert.ok(isKey('test-key_1.2'));
  for (const key of ['', 'test key', 'test-kéy', 'test\n']) {
    assert.ok(!isKey(key));
    const { calls, fetch } = google([200, {}]);
    await kind(listModels(key, { fetch }), 'key');
    assert.equal(calls.length, 0);
  }
});
