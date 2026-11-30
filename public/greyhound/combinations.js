(() => {
  const panel = document.querySelector('#combination-analysis');
  const find = selector => panel.querySelector(selector);
  const tabs = ['Tekli', 'İkili', 'Üçlü', 'Dörtlü', 'Beşli', 'Altılı'];
  const number = new Intl.NumberFormat('tr-TR');
  const percent = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1, style: 'percent' });
  const pairLabel = pair => pair.join(' × ');
  const oddsLabel = odds => odds.join(' + ');
  const byFrequency = (a, b) => b.races.length - a.races.length || a.pair[0] - b.pair[0] || a.pair[1] - b.pair[1];
  const verified = new Set(['excel kaydı', 'doğrulandı', 'doğrulanmış', 'kullanıcı bildirimiyle tamamlandı']);
  const summary = find('#combination-summary');
  const results = find('#combination-results');
  const exportButton = find('#combination-export');
  const startInput = find('#combination-start');
  const endInput = find('#combination-end');
  const minimumInput = find('#combination-minimum');
  let current = null;
  let archive = [];
  let report = null;
  let details = new Map();

  function combinations(odds) {
    const unique = new Map();
    for (let mask = 1; mask < (1 << odds.length); mask++) {
      const subset = odds.filter((_, index) => mask & (1 << index)).sort((a, b) => a - b);
      const key = subset.join('|');
      unique.set(key, { key, odds: subset, races: [], outcomes: new Map() });
    }
    return [...unique.values()];
  }

  function eligibleRaces(records, start, end) {
    const races = new Map();
    for (const race of records) {
      if (race.dateProvisional || !race.date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(race.time)
          || !verified.has(String(race.status).trim().toLocaleLowerCase('tr-TR')) || !E.resultOK(race)) continue;
      try {
        const id = E.identity(race);
        E.decimal(race.fc);
        const date = race.date.split('/').reverse().join('-');
        if ((start && date < start) || (end && date > end) || races.has(id)) continue;
        const odds = race.odds.map(E.format);
        races.set(id, { ...race, id: String(race.id), odds, pair: [odds[race.first - 1], odds[race.second - 1]] });
      } catch {
        // The archive can also contain records pending review.
      }
    }
    return [...races.values()].sort((a, b) => b.date.split('/').reverse().join('').localeCompare(a.date.split('/').reverse().join(''))
      || b.time.localeCompare(a.time) || b.id.localeCompare(a.id));
  }

  function addOutcome(outcomes, race) {
    const key = pairLabel(race.pair);
    if (!outcomes.has(key)) outcomes.set(key, { key, pair: race.pair, races: [] });
    outcomes.get(key).races.push(race);
  }

  function calculate(odds, records, { start, end, minimum }) {
    const all = combinations(odds);
    const lookup = new Map(all.map(item => [item.key, item]));
    const eligible = eligibleRaces(records, start, end);
    const baseline = new Map();
    for (const race of eligible) {
      addOutcome(baseline, race);
      for (const subset of combinations(race.odds)) {
        const item = lookup.get(subset.key);
        if (!item) continue;
        item.races.push(race);
        addOutcome(item.outcomes, race);
      }
    }

    const visible = all.filter(item => item.races.length >= minimum);
    const common = new Map();
    for (const item of visible) {
      item.distribution = [...item.outcomes.values()].sort(byFrequency);
      item.parents = item.odds.length > 1
        ? [...new Set(item.odds.map((_, index) => item.odds.filter((_, other) => index !== other).join('|')))]
          .map(key => lookup.get(key))
        : [];
      for (const outcome of item.distribution) {
        if (!common.has(outcome.key)) {
          common.set(outcome.key, { pair: outcome.pair, groups: [], unique: new Map() });
        }
        const entry = common.get(outcome.key);
        entry.groups.push(item);
        for (const race of outcome.races) entry.unique.set(race.id, race);
      }
    }
    const shared = [...common.values()].filter(item => item.groups.length > 1)
      .map(item => ({ ...item, races: [...item.unique.values()] })).sort(byFrequency);
    return { all, eligible, visible, shared, baseline, odds, start, end, minimum };
  }

  function mapping(pair, odds) {
    const first = odds.flatMap((odd, index) => odd === pair[0] ? [index + 1] : []);
    const second = odds.flatMap((odd, index) => odd === pair[1] ? [index + 1] : []);
    const valid = first.flatMap(a => second.filter(b => b !== a).map(b => a + ' × ' + b));
    if (valid.length) return valid.join(' veya ');
    const missing = [...new Set(pair.filter(odd => !odds.includes(odd)))];
    return missing.length
      ? 'Eşleştirilemedi · ' + missing.join(', ') + ' mevcut yarışta yok'
      : 'Eşleştirilemedi · ' + pair[0] + ' oranında iki tazı gerekli';
  }

  function raceButton(outcome) {
    const id = String(details.size);
    details.set(id, outcome);
    return '<button type="button" class="combo-pair" data-combo-races="' + id + '">' + esc(pairLabel(outcome.pair))
      + '<span class="combo-sr"> · Yarış ayrıntılarını aç</span></button>';
  }

  function distributionTable(item, data) {
    const total = item.races.length;
    if (!total) return '<p class="hint">Bu kombinasyon için eşleşen yarış bulunamadı.</p>';
    const rows = item.distribution.map(outcome => {
      const count = outcome.races.length;
      const share = count / total;
      const general = data.baseline.get(outcome.key).races.length / data.eligible.length;
      return '<tr><th scope="row">' + raceButton(outcome) + '</th><td>' + esc(mapping(outcome.pair, data.odds))
        + '</td><td>' + number.format(count) + '</td><td><strong>' + percent.format(share)
        + '</strong><span class="combo-bar" aria-hidden="true"><i style="width:' + share * 100
        + '%"></i></span></td><td>' + percent.format(general) + '</td></tr>';
    }).join('');
    return '<div class="combo-scroll" tabindex="0" aria-label="Sonuç dağılımı tablosu"><table class="combo-table"><thead><tr>'
      + '<th>Birinci × ikinci oranı</th><th>Mevcut tazılar</th><th>Adet</th><th>Geçmiş sıklık</th><th>Arşiv geneli</th>'
      + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function card(item, data) {
    const count = item.races.length;
    const warning = count > 0 && count < 10 ? '<p class="amber">Düşük örneklem · Bu dağılım ' + count + ' geçmiş yarışa dayanıyor.</p>' : '';
    const parent = item.parents.reduce((largest, candidate) => !largest || candidate.races.length > largest.races.length ? candidate : largest, null);
    const comparison = parent ? '<p class="hint">Örneklem · ' + esc(oddsLabel(parent.odds)) + ' (' + number.format(parent.races.length)
      + ' yarış) → bu kombinasyon (' + number.format(count) + ' yarış)</p>' : '';
    return '<details class="combo-card"><summary><strong>' + esc(oddsLabel(item.odds))
      + '</strong><span class="pill">' + number.format(count) + ' eşleşen yarış</span></summary><div class="combo-content">'
      + warning + comparison + distributionTable(item, data) + '</div></details>';
  }

  function sharedTable(data) {
    if (!data.shared.length) return '<p class="hint">Filtreyi geçen kombinasyonlarda ortak sonuç bulunamadı.</p>';
    const rows = data.shared.map(item => '<tr><th scope="row">' + raceButton(item) + '</th><td>'
      + esc(mapping(item.pair, data.odds)) + '</td><td>' + number.format(item.races.length) + '</td><td><details>'
      + '<summary>' + number.format(item.groups.length) + ' kombinasyon</summary><ul class="combo-list">'
      + item.groups.map(group => '<li>' + esc(oddsLabel(group.odds)) + '</li>').join('') + '</ul></details></td></tr>').join('');
    return '<div class="combo-scroll" tabindex="0" aria-label="Ortak sonuçlar tablosu"><table class="combo-table"><thead><tr>'
      + '<th>Birinci × ikinci oranı</th><th>Mevcut tazılar</th><th>Benzersiz yarış</th><th>Görüldüğü kombinasyonlar</th>'
      + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function refresh() {
    report = null;
    details = new Map();
    results.innerHTML = '';
    exportButton.disabled = true;
    const start = startInput.value;
    const end = endInput.value;
    const minimum = minimumInput.value === '' ? 0 : minimumInput.valueAsNumber;
    if (!startInput.validity.valid || !endInput.validity.valid || !minimumInput.validity.valid
        || !Number.isInteger(minimum) || minimum < 0) {
      summary.textContent = 'Filtreleri kontrol et. Minimum yarış sayısı sıfır veya daha büyük bir tam sayı olmalı.';
      return;
    }
    if (start && end && start > end) {
      summary.textContent = 'Başlangıç tarihi bitiş tarihinden sonra olamaz.';
      return;
    }
    if (!current) {
      summary.textContent = 'Altı oranı girip Geçmişte ara düğmesine bas.';
      return;
    }
    report = calculate(current, archive, { start, end, minimum });
    const { all, visible, eligible } = report;
    summary.textContent = '63 konumsal kombinasyon · ' + all.length + ' benzersiz kombinasyon · '
      + visible.length + ' filtreyi geçen kombinasyon · ' + number.format(eligible.length) + ' uygun arşiv yarışı';
    if (!visible.length) {
      results.innerHTML = '<p class="hint">Bu filtrelerle gösterilecek kombinasyon yok.</p>';
      return;
    }
    const groups = tabs.map((label, index) => {
      const items = visible.filter(item => item.odds.length === index + 1)
        .sort((a, b) => b.races.length - a.races.length || a.key.localeCompare(b.key));
      if (!items.length) return '';
      return '<details class="combo-group"' + (index === 2 ? ' open' : '') + '><summary><strong>'
        + label + ' oran analizi</strong><span class="pill">' + items.length + ' kombinasyon</span></summary>'
        + '<div class="combo-cards">' + items.map(item => card(item, report)).join('') + '</div></details>';
    });
    results.innerHTML = groups.join('') + '<details class="combo-group"><summary><strong>Ortak Sonuçlar</strong><span class="pill">'
      + report.shared.length + ' sıralı sonuç</span></summary><div class="combo-content"><p class="hint">'
      + 'Her sonuç için Race ID bir kez sayılır. Bir yarış birden fazla kombinasyonda yer alabilir.</p>'
      + sharedTable(report) + '</div></details>';
    exportButton.disabled = false;
  }

  function showRaces(outcome) {
    const dialog = find('#combination-dialog');
    find('#combination-dialog-title').textContent = pairLabel(outcome.pair) + ' · ' + number.format(outcome.races.length) + ' geçmiş yarış';
    find('#combination-dialog-races').innerHTML = outcome.races.map(race => '<li><strong>#' + esc(race.id) + '</strong> · '
      + esc(race.date) + ' · ' + esc(race.time) + '<div class="combo-race-odds">'
      + race.odds.map((odd, index) => '<span><i class="dog d' + (index + 1) + '">' + (index + 1) + '</i>' + esc(odd) + '</span>').join('')
      + '</div><span>Birinci ' + race.first + '. tazı · İkinci ' + race.second + '. tazı · FC ' + esc(E.format(race.fc)) + '</span></li>').join('');
    dialog.showModal();
  }

  function workbookRows(data) {
    const summaryRows = [['Başlangıç', data.start, 'Bitiş', data.end, 'Minimum yarış', data.minimum],
      ['Girilen oranlar', ...data.odds],
      ['Kombinasyon', 'Eşleşen yarış', 'Birinci oran', 'İkinci oran', 'Mevcut tazılar', 'Adet', 'Geçmiş sıklık (%)', 'Arşiv geneli (%)']];
    const sharedRows = [['Birinci oran', 'İkinci oran', 'Mevcut tazılar', 'Benzersiz yarış', 'Kombinasyon sayısı', 'Kombinasyonlar']];
    const raceRows = [['Kombinasyon', 'Race ID', 'Tarih', 'Saat', ...data.odds.map((_, i) => (i + 1) + '. Tazı'),
      'Birinci tazı', 'İkinci tazı', 'FC', 'Birinci oran', 'İkinci oran']];
    for (const item of data.visible) {
      const combo = oddsLabel(item.odds);
      if (!item.races.length) summaryRows.push([combo, 0]);
      for (const outcome of item.distribution) {
        summaryRows.push([combo, item.races.length, ...outcome.pair, mapping(outcome.pair, data.odds), outcome.races.length,
          100 * outcome.races.length / item.races.length, 100 * data.baseline.get(outcome.key).races.length / data.eligible.length]);
        for (const race of outcome.races) {
          raceRows.push([combo, race.id, race.date, race.time, ...race.odds, race.first, race.second, Number(race.fc), ...race.pair]);
        }
      }
    }
    for (const item of data.shared) {
      sharedRows.push([...item.pair, mapping(item.pair, data.odds), item.races.length, item.groups.length,
        item.groups.map(group => oddsLabel(group.odds)).join(' / ')]);
    }
    return [['Kombinasyon Özeti', summaryRows], ['Ortak Sonuçlar', sharedRows], ['Yarış Ayrıntıları', raceRows]];
  }

  async function exportReport() {
    if (!report) return;
    const status = find('#combination-export-status');
    exportButton.disabled = true;
    status.textContent = '';
    try {
      await downloadArchiveWorkbook(workbookRows(report), 'ERENIM_ORAN_KOMBINASYON_ANALIZI.xlsx');
      status.textContent = 'Excel dosyası hazırlandı.';
    } catch {
      status.textContent = 'Excel dosyası hazırlanamadı.';
    } finally {
      exportButton.disabled = !report?.visible.length;
    }
  }

  document.querySelector('#go-combination').addEventListener('click', () => {
    find('#combination-title').focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'start' });
  });
  panel.addEventListener('click', event => {
    const button = event.target.closest('[data-combo-races]');
    if (button) showRaces(details.get(button.dataset.comboRaces));
  });
  for (const input of [startInput, endInput, minimumInput]) input.addEventListener('input', refresh);
  exportButton.addEventListener('click', exportReport);
  window.GreyhoundCombinations = {
    update(odds, records) {
      archive = records;
      try {
        E.key(odds);
        current = odds.map(E.format);
      } catch {
        current = null;
      }
      refresh();
    },
    replaceArchive(records) {
      archive = records;
      refresh();
    }
  };
})();
