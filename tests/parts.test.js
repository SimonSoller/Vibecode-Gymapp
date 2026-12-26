import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSet } from '../logic.js';
import { splitFigures } from '../ui/parts.js';

const parts = (text) => splitFigures(text).flatMap((group) => group.parts);
const numbers = (text) => parts(text).filter((p) => p.num).map((p) => p.text);
const kept = (text) => splitFigures(text).filter((g) => g.keep).map((g) => g.parts.map((p) => p.text).join(''));

test('splitting a set keeps its text and finds the numbers', () => {
  const sets = [
    [{ loadType: 'bodyweight', metric: 'reps' }, { weight: 12.5, value: 15, rir: 1 }, ['12,5', '15']],
    [{ loadType: 'assisted', metric: 'reps' }, { weight: 30, value: 8, rir: 2 }, ['−30', '8']],
    [{ loadType: 'external', metric: 'reps' }, { weight: 0, value: 10 }, ['10']],
    [{ loadType: 'bodyweight', metric: 'seconds' }, { weight: 0, value: 60, rir: 0 }, ['60']],
  ];
  for (const [exercise, set, expected] of sets) {
    const text = formatSet(exercise, set);
    assert.equal(parts(text).map((p) => p.text).join(''), text);
    assert.deepEqual(numbers(text), expected, text);
  }
});

test('lines break between weight, repetitions and RIR only', () => {
  assert.deepEqual(kept('KG + 12,5 kg × 15 @ 1 RIR'), ['12,5 kg', '× 15', '@ 1 RIR']);
  assert.deepEqual(kept('- × 60 s @ 2+ RIR'), ['× 60 s', '@ 2+ RIR']);
});

test('values of tiles and readouts', () => {
  for (const [text, number] of [['12.450 kg', '12.450'], ['+5 %', '+5'], ['−2,5 %', '−2,5'], ['±0 %', '±0'], ['90 s', '90'], ['12 Wdh', '12'], ['3', '3']]) {
    assert.deepEqual(numbers(text), [number], text);
    assert.equal(parts(text).map((p) => p.text).join(''), text);
  }
});

test('a counted word stays with its number', () => {
  assert.deepEqual(kept('45 min · 6 Sätze · ca. 50 Min., 8 Trainings in 2 Monaten, vor 4 Wochen'),
    ['45 min', '6 Sätze', '50 Min.', '8 Trainings', '2 Monaten', '4 Wochen']);
});
