import test from 'node:test';
import assert from 'node:assert/strict';
import { orderedExactaPermutations, evaluateCfcPortfolio, cfcFrequencies } from './cfc-core.mjs';

test('three-dog CFC expands to six ordered exacta tickets', () => {
  assert.deepEqual(orderedExactaPermutations([4, 3, 1]), [
    [4, 3], [4, 1], [3, 4], [3, 1], [1, 4], [1, 3],
  ]);
});

test('portfolio applies 50 TL to every ordered ticket and settles only the exact result', () => {
  const result = evaluateCfcPortfolio([
    [4, 3, 1], [4, 1, 2], [4, 1, 6], [5, 2, 4],
  ], { first: 1, second: 2, fc: 19.2 }, 50);

  assert.equal(result.selections.length, 4);
  assert.equal(result.selections.filter(selection => selection.hit).length, 1);
  assert.deepEqual(result.selections.find(selection => selection.hit).winningLine, [1, 2]);
  assert.equal(result.totalCost, 1200);
  assert.equal(result.grossReturn, 960);
  assert.equal(result.net, -240);
});

test('two-dog CFC costs two ordered lines', () => {
  const result = evaluateCfcPortfolio([[1, 2]], { first: 1, second: 2, fc: 19.2 }, 50);
  assert.equal(result.selections[0].orderedLines, 2);
  assert.equal(result.totalCost, 100);
  assert.equal(result.grossReturn, 960);
  assert.equal(result.net, 860);
});

test('frequency counts a top-two pair in either order', () => {
  const result = cfcFrequencies([
    { first: 1, second: 2 },
    { first: 2, second: 1 },
    { first: 3, second: 4 },
  ], 3);
  const set123 = result.find(item => item.dogs.join(',') === '1,2,3');
  assert.equal(set123.hits, 2);
  assert.equal(set123.frequency, 2 / 3);
});

test('invalid duplicate dogs are rejected', () => {
  assert.throws(() => orderedExactaPermutations([1, 1, 2]), /ayn� taz�/);
});

