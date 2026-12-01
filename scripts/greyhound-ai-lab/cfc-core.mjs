const ALL_DOGS = [1, 2, 3, 4, 5, 6];

function normalizeDogs(dogs) {
  if (!Array.isArray(dogs) || ![2, 3].includes(dogs.length)) {
    throw new TypeError('CFC se�imi 2 veya 3 farkl� taz�dan olu�mal�.');
  }
  const normalized = dogs.map(Number);
  if (normalized.some(dog => !Number.isInteger(dog) || dog < 1 || dog > 6)) {
    throw new RangeError('Taz� numaralar� 1 ile 6 aras�nda olmal�.');
  }
  if (new Set(normalized).size !== normalized.length) {
    throw new RangeError('Bir CFC i�inde ayn� taz� iki kez se�ilemez.');
  }
  return normalized;
}

export function orderedExactaPermutations(dogs) {
  const selection = normalizeDogs(dogs);
  return selection.flatMap(first =>
    selection.filter(second => second !== first).map(second => [first, second])
  );
}

function combinations(values, size, start = 0, prefix = [], result = []) {
  if (prefix.length === size) {
    result.push(prefix);
    return result;
  }
  for (let i = start; i <= values.length - (size - prefix.length); i += 1) {
    combinations(values, size, i + 1, [...prefix, values[i]], result);
  }
  return result;
}

export function evaluateCfcPortfolio(selections, result, stakePerExacta = 50) {
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new TypeError('En az bir CFC se�imi gerekli.');
  }
  const first = Number(result?.first);
  const second = Number(result?.second);
  const fc = Number(result?.fc);
  const stake = Number(stakePerExacta);
  if (![first, second].every(n => Number.isInteger(n) && n >= 1 && n <= 6) || first === second) {
    throw new RangeError('Yar�� sonucu iki farkl� taz� numaras� i�ermeli.');
  }
  if (!Number.isFinite(fc) || fc < 0) throw new RangeError('FC de�eri ge�ersiz.');
  if (!Number.isFinite(stake) || stake < 0) throw new RangeError('Birim yat�r�m ge�ersiz.');

  const evaluated = selections.map((entry, index) => {
    const dogs = normalizeDogs(Array.isArray(entry) ? entry : entry?.dogs);
    const permutations = orderedExactaPermutations(dogs);
    const winningLine = permutations.find(([a, b]) => a === first && b === second) ?? null;
    const cost = permutations.length * stake;
    const grossReturn = winningLine ? fc * stake : 0;
    return {
      id: Array.isArray(entry) ? String(index + 1) : String(entry.id ?? index + 1),
      dogs,
      orderedLines: permutations.length,
      winningLine,
      hit: Boolean(winningLine),
      cost,
      grossReturn,
      net: grossReturn - cost,
    };
  });

  const totalCost = evaluated.reduce((sum, item) => sum + item.cost, 0);
  const grossReturn = evaluated.reduce((sum, item) => sum + item.grossReturn, 0);
  return {
    stakePerExacta: stake,
    result: { first, second, fc },
    selections: evaluated,
    totalCost,
    grossReturn,
    net: grossReturn - totalCost,
  };
}

export function cfcFrequencies(races, selectionSize) {
  if (![2, 3].includes(selectionSize)) throw new RangeError('CFC boyutu 2 veya 3 olmal�.');
  const valid = races.filter(race => {
    const first = Number(race.first);
    const second = Number(race.second);
    return Number.isInteger(first) && first >= 1 && first <= 6 &&
      Number.isInteger(second) && second >= 1 && second <= 6 && first !== second;
  });
  const sets = combinations(ALL_DOGS, selectionSize);
  return sets.map(dogs => {
    const hits = valid.reduce((count, race) => {
      const first = Number(race.first);
      const second = Number(race.second);
      return count + (dogs.includes(first) && dogs.includes(second) ? 1 : 0);
    }, 0);
    return {
      dogs,
      hits,
      races: valid.length,
      frequency: valid.length ? hits / valid.length : null,
    };
  }).sort((a, b) => b.hits - a.hits || a.dogs.join('').localeCompare(b.dogs.join('')));
}

