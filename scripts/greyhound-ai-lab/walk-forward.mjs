import { readFile } from 'node:fs/promises';
import { trainPairModels, comparePairProbabilities, rankCfcCandidates } from './model-core.mjs';
import { evaluateCfcPortfolio } from './cfc-core.mjs';

const races = JSON.parse(await readFile(new URL('./race-data.json', import.meta.url), 'utf8'));
const dates = [...new Set(races.map(race => race.date))].sort();
const totals = new Map();
const folds = [];

for (let index = 3; index < dates.length; index += 1) {
  const history = races.filter(race => race.date < dates[index]);
  const test = races.filter(race => race.date === dates[index]);
  const { models } = trainPairModels(history);
  const fold = { date: dates[index], trainRaces: history.length, testRaces: test.length, models: {} };

  for (const [name, predict] of Object.entries(models)) {
    const score = totals.get(name) ?? { races: 0, brier: 0, logLoss: 0, exactPairHits: 0, hitSlips: 0, hitRaces: 0, cost: 0, grossReturn: 0 };
    let foldHits = 0;
    let foldGross = 0;
    for (const race of test) {
      const probabilities = predict(race);
      const result = comparePairProbabilities(probabilities, race);
      score.races += 1;
      score.brier += result.brier;
      score.logLoss += result.logLoss;
      if ([...probabilities].sort((a, b) => b[1] - a[1])[0][0] === result.actualPair) score.exactPairHits += 1;

      const selections = rankCfcCandidates(probabilities, 3, 4).map(candidate => candidate.dogs);
      const settlement = evaluateCfcPortfolio(selections, { first: race.first, second: race.second, fc: race.fc }, 50);
      const hits = settlement.selections.filter(selection => selection.hit).length;
      score.hitSlips += hits;
      foldHits += hits;
      if (hits > 0) score.hitRaces += 1;
      score.cost += settlement.totalCost;
      score.grossReturn += settlement.grossReturn;
      foldGross += settlement.grossReturn;
    }
    totals.set(name, score);
    fold.models[name] = { hitSlips: foldHits, cost: test.length * 1200, grossReturn: +foldGross.toFixed(2), net: +(foldGross - test.length * 1200).toFixed(2) };
  }
  folds.push(fold);
}

const summary = Object.fromEntries([...totals].map(([name, item]) => [name, {
  races: item.races,
  pairBrier: +(item.brier / item.races).toFixed(4),
  pairLogLoss: +(item.logLoss / item.races).toFixed(4),
  mostLikelyPairCorrect: item.exactPairHits,
  winningTriplets: item.hitSlips,
  tripletHitRatePct: +(100 * item.hitSlips / (item.races * 4)).toFixed(2),
  racesWithAtLeastOneHit: item.hitRaces,
  cost: item.cost,
  grossReturn: +item.grossReturn.toFixed(2),
  net: +(item.grossReturn - item.cost).toFixed(2),
}]));

console.log(JSON.stringify({ method: 'expanding-window, earliest three dates train-only, each later date tested after its predecessors', folds, summary }, null, 2));
