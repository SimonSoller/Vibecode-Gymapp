import test from 'node:test';
import assert from 'node:assert/strict';
import { askGemini, BASE, GeminiError, isKey, parseSummary, rankModels } from '../gemini.js';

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
    'gemini-4-flash', 'gemini-3.10-flash', 'gemini-3.9-flash', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite',
    'gemini-2.5-flash-lite',
  ]);
  assert.deepEqual(rankModels([model('gemini-9-flash', ['embedContent'])]), []);
  assert.deepEqual(rankModels([{ name: 'models/gemini-9-flash', supportedGenerationMethods: ['generateContent'] }]),
    [{ id: 'gemini-9-flash', name: 'gemini-9-flash' }]);
  for (const odd of [null, {}, 'x', [null, 7, { name: 3 }, { name: 'models/gemini-9-flash' }]]) assert.deepEqual(rankModels(odd), []);
});

const answer = (text) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const points = { strong: 'Gut.', watch: 'Nichts.', next: '40 kg × 9.' };

test('parseSummary: joins the text without thoughts and tidies it', () => {
  const json = JSON.stringify(points);
  assert.deepEqual(parseSummary(answer(json)), points);
  assert.deepEqual(parseSummary({
    candidates: [{ content: { parts: [{ text: 'hm', thought: true }, { text: json.slice(0, 9) }, { text: json.slice(9) }] } }],
  }), points);
  assert.deepEqual(parseSummary(answer(JSON.stringify({ strong: '- **Stark**\n  so', watch: '• a  b', next: 'c', more: 1 }))),
    { strong: 'Stark so', watch: 'a b', next: 'c' });
  const change = { kind: 'rest', exercise: 1, value: 150 };
  assert.deepEqual(parseSummary(answer(JSON.stringify({ ...points, change }))), { ...points, change });
  for (const none of [null, 'x', {}, { kind: 'none' }]) {
    assert.deepEqual(parseSummary(answer(JSON.stringify({ ...points, change: none }))), points);
  }
  const long = parseSummary(answer(JSON.stringify({ ...points, strong: 'Wort '.repeat(200) }))).strong;
  assert.ok(long.length <= 400);
  assert.ok(long.endsWith('Wort…'));
  assert.equal(parseSummary(answer(JSON.stringify({ ...points, strong: 'x'.repeat(900) }))).strong.length, 400);
  for (const odd of [null, {}, { candidates: [] }, { candidates: [{ content: { parts: 'x' } }] }, answer('no json'),
    answer('null'), answer('[]'), answer(JSON.stringify({ ...points, next: '  ' })), answer(JSON.stringify({ ...points, watch: 4 }))]) {
    assert.equal(parseSummary(odd), null, JSON.stringify(odd));
  }
});

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const LIST = { models: ['gemini-5-flash', 'gemini-4-flash', 'gemini-3-flash', 'gemini-2.5-flash', 'gemini-2-flash'].map((id) => model(id)) };
const good = () => reply(200, answer(JSON.stringify(points)));

// A fake Google: `list` answers the list of models, `generate` the n-th request for an answer.
function google({ list = () => reply(200, LIST), generate = good } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/models?')) return list(init);
    return generate(calls.length - 2, init);
  };
  return { calls, fetch };
}
const kind = (promise, expected) => assert.rejects(promise, (error) => {
  assert.ok(error instanceof GeminiError);
  assert.equal(error.kind, expected, error.message);
  assert.doesNotMatch(error.message, /test-key/);
  return true;
});

test('askGemini: the best model, the key in its header only', async () => {
  const { calls, fetch } = google();
  assert.deepEqual(await askGemini('test-key', 'Frage', { fetch }), { ...points, model: 'GEMINI-5-FLASH' });
  assert.deepEqual(calls.map((c) => c.url),
    [`${BASE}/models?pageSize=1000`, `${BASE}/models/gemini-5-flash:generateContent`]);
  for (const { url, init } of calls) {
    assert.equal(init.headers['x-goog-api-key'], 'test-key');
    assert.doesNotMatch(url, /test-key/);
  }
  const body = JSON.parse(calls[1].init.body);
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'Frage' }] }]);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(body.generationConfig.responseSchema.required, ['strong', 'watch', 'next', 'change']);
  assert.deepEqual(body.generationConfig.responseSchema.properties.change.required, ['kind']);
  assert.equal(body.generationConfig.maxOutputTokens, 8192);
  assert.ok(!('temperature' in body.generationConfig) && !('thinkingConfig' in body.generationConfig));
});

test('askGemini: the next model after a failure of one, at most four', async () => {
  const failures = [[429, {}], [404, {}], [400, { error: { status: 'INVALID_ARGUMENT' } }], [503, 'oops'], [200, {}], [200, 'oops']];
  for (const failure of failures) {
    const { fetch } = google({ generate: (n) => (n === 0 ? reply(...failure) : good()) });
    assert.equal((await askGemini('test-key', 'x', { fetch })).model, 'GEMINI-4-FLASH');
  }
  for (const [status, expected] of [[429, 'quota'], [500, 'busy']]) {
    const { calls, fetch } = google({ generate: () => reply(status, {}) });
    await kind(askGemini('test-key', 'x', { fetch }), expected);
    assert.equal(calls.length, 5);
  }
  const mixed = google({ generate: (n) => reply(n ? 429 : 500, {}) });
  await kind(askGemini('test-key', 'x', { fetch: mixed.fetch }), 'busy');
});

test('askGemini: what no other model can help with stops at once', async () => {
  const invalid = () => reply(400, { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } });
  const cases = [
    [invalid, 'key'], [() => reply(401, {}), 'key'], [() => reply(403, 'no'), 'key'],
    [() => reply(400, { error: { status: 'FAILED_PRECONDITION' } }), 'region'],
    [() => { throw new TypeError('test-key is no header'); }, 'offline'],
  ];
  for (const [response, expected] of cases) {
    for (const part of ['list', 'generate']) {
      const { calls, fetch } = google({ [part]: response });
      await kind(askGemini('test-key', 'x', { fetch }), expected);
      assert.equal(calls.length, part === 'list' ? 1 : 2);
    }
  }
});

test('askGemini: a list that is no use', async () => {
  for (const [status, body, expected] of [
    [500, {}, 'busy'], [429, {}, 'quota'], [200, 'oops', 'busy'], [200, { models: 'x' }, 'busy'],
    [200, { models: [model('gemini-9-pro')] }, 'model'],
  ]) {
    await kind(askGemini('test-key', 'x', { fetch: google({ list: () => reply(status, body) }).fetch }), expected);
  }
});

test('askGemini: a request that takes too long is given up, one that is dropped too', async () => {
  // Like fetch: it fails once its signal is aborted, also if that was before the call.
  const hang = ({ signal }) => new Promise((_, fail) => {
    const stop = () => fail(new DOMException('', 'AbortError'));
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop);
  });
  const slow = google({ generate: (n, init) => (n === 0 ? hang(init) : good()) });
  assert.equal((await askGemini('test-key', 'x', { fetch: slow.fetch, timeout: 20 })).model, 'GEMINI-4-FLASH');
  const never = google({ generate: (_, init) => hang(init) });
  await kind(askGemini('test-key', 'x', { fetch: never.fetch, timeout: 5 }), 'timeout');
  assert.equal(never.calls.length, 5);
  await kind(askGemini('test-key', 'x', { fetch: google({ list: hang }).fetch, timeout: 5 }), 'timeout');

  const controller = new AbortController();
  const dropped = google({ generate: (_, init) => { controller.abort(); return hang(init); } });
  await kind(askGemini('test-key', 'x', { fetch: dropped.fetch, signal: controller.signal }), 'aborted');
  assert.equal(dropped.calls.length, 2);
});

test('askGemini: a key that no header takes is refused before any request', async () => {
  assert.ok(isKey('test-key_1.2'));
  for (const key of ['', 'test key', 'test-kéy', 'test\n']) {
    assert.ok(!isKey(key));
    const { calls, fetch } = google();
    await kind(askGemini(key, 'x', { fetch }), 'key');
    assert.equal(calls.length, 0);
  }
});
