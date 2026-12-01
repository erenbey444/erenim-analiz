import test from 'node:test';
import assert from 'node:assert/strict';
import { marketPairProbabilities, trainPairModels, rankCfcCandidates, comparePairProbabilities } from './model-core.mjs';

test('market pair probabilities sum to one and are uniform for equal odds', () => {
  const pairs = marketPairProbabilities({ odds: [4, 4, 4, 4, 4, 4] });
  assert.equal(pairs.size, 15);
  assert.ok(Math.abs([...pairs.values()].reduce((sum, p) => sum + p, 0) - 1) < 1e-12);
  assert.ok([...pairs.values()].every(p => Math.abs(p - 1 / 15) < 1e-12));
});

test('three-dog CFC probability is the sum of its three unordered exacta pairs', () => {
  const pairs = new Map([
    ['1-2', 0.1], ['1-3', 0.08], ['2-3', 0.07],
    ['1-4', 0.1], ['2-4', 0.1], ['3-4', 0.1],
    ['1-5', 0.1], ['2-5', 0.1], ['3-5', 0.1], ['4-5', 0.05],
    ['1-6', 0.02], ['2-6', 0.02], ['3-6', 0.02], ['4-6', 0.02], ['5-6', 0.02],
  ]);
  const candidate = rankCfcCandidates(pairs, 3, 20).find(item => item.dogs.join(',') === '1,2,3');
  assert.equal(candidate.probability, 0.25);
});

test('pair logistic and smoothed-rank models return normalized probabilities', () => {
  const history = [
    { odds: [3, 4, 5, 6, 7, 8], first: 1, second: 2 },
    { odds: [3, 5, 4, 6, 8, 7], first: 3, second: 1 },
    { odds: [4, 3, 5, 7, 6, 8], first: 2, second: 4 },
    { odds: [3, 4, 6, 5, 7, 8], first: 1, second: 3 },
    { odds: [5, 3, 4, 6, 7, 8], first: 2, second: 3 },
    { odds: [4, 5, 3, 7, 6, 8], first: 3, second: 1 },
  ];
  const trained = trainPairModels(history, { logistic: { iterations: 300, learningRate: 0.1 } });
  assert.equal(trained.racesUsed, 6);
  for (const [name, model] of Object.entries(trained.models)) {
    const probabilities = model({ odds: [3.5, 4.2, 4.8, 5.5, 6.4, 7.3] });
    assert.equal(probabilities.size, 15, name);
    assert.ok(Math.abs([...probabilities.values()].reduce((sum, p) => sum + p, 0) - 1) < 1e-10, name);
    assert.ok([...probabilities.values()].every(p => p >= 0 && p <= 1), name);
  }
});

test('pair model scoring evaluates the unordered first-two result', () => {
  const pairs = marketPairProbabilities({ odds: [4, 4, 4, 4, 4, 4] });
  const score = comparePairProbabilities(pairs, { first: 1, second: 2 });
  assert.equal(score.actualPair, '1-2');
  assert.ok(Math.abs(score.actualPairProbability - 1 / 15) < 1e-12);
});

