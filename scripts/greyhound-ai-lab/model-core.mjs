import { cfcFrequencies } from './cfc-core.mjs';

const PAIRS = [];
for (let a = 1; a <= 6; a += 1) {
  for (let b = a + 1; b <= 6; b += 1) PAIRS.push([a, b]);
}

function validateOdds(race) {
  if (!Array.isArray(race?.odds) || race.odds.length !== 6 || race.odds.some(value => !Number.isFinite(Number(value)) || Number(value) <= 1)) {
    throw new TypeError('Her yar��ta 1-6 aras�ndaki taz�lar i�in alt� ge�erli oran gerekli.');
  }
  return race.odds.map(Number);
}

function actualPair(race) {
  const first = Number(race.first);
  const second = Number(race.second);
  if (![first, second].every(dog => Number.isInteger(dog) && dog >= 1 && dog <= 6) || first === second) {
    throw new TypeError('E�itim yar���nda farkl� birinci ve ikinci taz�lar gerekli.');
  }
  return first < second ? [first, second] : [second, first];
}

function pairKey(pair) {
  return pair[0] < pair[1] ? `${pair[0]}-${pair[1]}` : `${pair[1]}-${pair[0]}`;
}

function oddsRanks(odds) {
  return odds.map((value, index) => ({ dog: index + 1, value }))
    .sort((a, b) => a.value - b.value || a.dog - b.dog)
    .reduce((ranks, entry, index) => {
      ranks[entry.dog] = index + 1;
      return ranks;
    }, {});
}

function rankPairKey(pair, ranks) {
  const a = ranks[pair[0]];
  const b = ranks[pair[1]];
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

export function marketPairProbabilities(race) {
  const odds = validateOdds(race);
  const strengths = odds.map(odd => 1 / odd);
  const total = strengths.reduce((sum, value) => sum + value, 0);
  const probabilities = new Map(PAIRS.map(pair => [pairKey(pair), 0]));
  for (let first = 0; first < 6; first += 1) {
    for (let second = 0; second < 6; second += 1) {
      if (first === second) continue;
      const ordered = strengths[first] / total * strengths[second] / (total - strengths[first]);
      const key = pairKey([first + 1, second + 1]);
      probabilities.set(key, probabilities.get(key) + ordered);
    }
  }
  return probabilities;
}

function pairFeature(pair, odds) {
  const logStrengths = odds.map(odd => Math.log(1 / odd));
  const a = pair[0] - 1;
  const b = pair[1] - 1;
  const identity = PAIRS.map(candidate => Number(pairKey(candidate) === pairKey(pair)));
  return [logStrengths[a] + logStrengths[b], Math.abs(logStrengths[a] - logStrengths[b]), ...identity];
}

function fitPairSoftmax(races, { iterations = 3000, learningRate = 0.12, l2 = 0.25 } = {}) {
  const rows = races.map(race => {
    const odds = validateOdds(race);
    const target = pairKey(actualPair(race));
    return {
      candidates: PAIRS.map(pair => ({ pair, x: pairFeature(pair, odds) })),
      target,
    };
  });
  const featureCount = rows[0].candidates[0].x.length;
  const means = Array.from({ length: featureCount }, (_, column) =>
    rows.reduce((sum, row) => sum + row.candidates.reduce((s, item) => s + item.x[column], 0), 0) / (rows.length * PAIRS.length)
  );
  const sds = means.map((_, column) => {
    const variance = rows.reduce((sum, row) => sum + row.candidates.reduce((s, item) => s + (item.x[column] - means[column]) ** 2, 0), 0) / (rows.length * PAIRS.length);
    return Math.sqrt(variance) || 1;
  });
  const scale = x => x.map((value, index) => (value - means[index]) / sds[index]);
  for (const row of rows) row.candidates.forEach(item => { item.x = scale(item.x); });

  const coefficients = new Array(featureCount).fill(0);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const gradient = new Array(featureCount).fill(0);
    for (const row of rows) {
      const scores = row.candidates.map(item => item.x.reduce((sum, value, index) => sum + value * coefficients[index], 0));
      const max = Math.max(...scores);
      const expScores = scores.map(score => Math.exp(score - max));
      const denominator = expScores.reduce((sum, value) => sum + value, 0);
      row.candidates.forEach((item, index) => {
        const predicted = expScores[index] / denominator;
        const error = predicted - Number(pairKey(item.pair) === row.target);
        item.x.forEach((value, column) => { gradient[column] += error * value; });
      });
    }
    for (let column = 0; column < featureCount; column += 1) {
      coefficients[column] -= learningRate * (gradient[column] / rows.length + l2 * coefficients[column]);
    }
  }
  return race => {
    const odds = validateOdds(race);
    const scores = PAIRS.map(pair => pairFeature(pair, odds)
      .map((value, index) => (value - means[index]) / sds[index])
      .reduce((sum, value, index) => sum + value * coefficients[index], 0));
    const max = Math.max(...scores);
    const exps = scores.map(score => Math.exp(score - max));
    const total = exps.reduce((sum, value) => sum + value, 0);
    return new Map(PAIRS.map((pair, index) => [pairKey(pair), exps[index] / total]));
  };
}

function fitSmoothedRankFrequency(races, alpha = 15) {
  const counts = new Map(PAIRS.map(([a, b]) => [`${a}-${b}`, 0]));
  for (const race of races) {
    const ranks = oddsRanks(validateOdds(race));
    counts.set(rankPairKey(actualPair(race), ranks), counts.get(rankPairKey(actualPair(race), ranks)) + 1);
  }
  const sampleCount = races.length;
  return race => {
    const ranks = oddsRanks(validateOdds(race));
    const weights = PAIRS.map(pair => counts.get(rankPairKey(pair, ranks)) + alpha / PAIRS.length);
    const total = weights.reduce((sum, value) => sum + value, 0);
    return new Map(PAIRS.map((pair, index) => [pairKey(pair), weights[index] / total]));
  };
}

export function trainPairModels(history, options = {}) {
  const usable = history.filter(race => {
    try {
      validateOdds(race);
      actualPair(race);
      return true;
    } catch {
      return false;
    }
  });
  if (usable.length === 0) return { racesUsed: 0, models: {} };
  const logistic = fitPairSoftmax(usable, options.logistic);
  const rankFrequency = fitSmoothedRankFrequency(usable, options.rankSmoothing ?? 15);
  return {
    racesUsed: usable.length,
    models: {
      market: race => marketPairProbabilities(race),
      pairLogistic: logistic,
      smoothedRankFrequency: rankFrequency,
    },
  };
}

function choose(values, size, start = 0, prefix = [], result = []) {
  if (prefix.length === size) return [...result, prefix];
  let output = result;
  for (let index = start; index <= values.length - (size - prefix.length); index += 1) {
    output = choose(values, size, index + 1, [...prefix, values[index]], output);
  }
  return output;
}

export function rankCfcCandidates(pairProbabilities, selectionSize = 3, limit = 4) {
  if (![2, 3].includes(selectionSize)) throw new RangeError('CFC boyutu 2 veya 3 olmal�.');
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('�neri say�s� en az 1 olmal�.');
  const pairMass = pairProbabilities instanceof Map ? pairProbabilities : new Map(Object.entries(pairProbabilities ?? {}));
  const candidates = choose([1, 2, 3, 4, 5, 6], selectionSize).map(dogs => {
    let probability = 0;
    for (const pair of choose(dogs, 2)) probability += pairMass.get(pairKey(pair)) ?? 0;
    return { dogs, probability };
  });
  return candidates.sort((a, b) => b.probability - a.probability || a.dogs.join('').localeCompare(b.dogs.join(''))).slice(0, limit);
}

export function comparePairProbabilities(pairProbabilities, result) {
  const target = pairKey(actualPair(result));
  const p = pairProbabilities.get(target) ?? 0;
  const brier = PAIRS.reduce((sum, pair) => sum + ((pairProbabilities.get(pairKey(pair)) ?? 0) - Number(pairKey(pair) === target)) ** 2, 0);
  return { actualPair: target, actualPairProbability: p, logLoss: -Math.log(Math.max(p, 1e-12)), brier };
}

export function pairFrequencyBaseline(history) {
  return cfcFrequencies(history, 2);
}

