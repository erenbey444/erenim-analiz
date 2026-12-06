export function windowFeatures(snapshots, now = Date.now()) {
  const sorted = snapshots.filter(s => Date.parse(s.receivedAt) <= now).sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  const latest = sorted.at(-1);
  if (!latest) return { windows: {}, latest: null };
  const windows = {};
  for (const minutes of [1, 3, 5, 10]) {
    const cutoff = Date.parse(latest.receivedAt) - minutes * 60000;
    const first = sorted.findLast(s => Date.parse(s.receivedAt) <= cutoff);
    if (!first || cutoff - Date.parse(first.receivedAt) > 90000) { windows[minutes] = null; continue; }
    const between = sorted.filter(s => Date.parse(s.receivedAt) >= Date.parse(first.receivedAt));
    if (between.some((s, i) => i && Date.parse(s.receivedAt) - Date.parse(between[i - 1].receivedAt) > 90000)) { windows[minutes] = null; continue; }
    const deltas = {};
    for (const key of ['shotsOnTarget', 'shots', 'corners', 'xg', 'dangerousAttacks']) {
      if (typeof latest[key] !== 'number' || typeof first[key] !== 'number') { deltas[key] = null; continue; }
      const values = between.map(s => s[key]);
      deltas[key] = values.some((v, i) => typeof v !== 'number' || (i && v < values[i - 1])) ? null : latest[key] - first[key];
    }
    windows[minutes] = deltas;
  }
  return { windows, latest };
}
export function assessRadar(snapshots, model, now = Date.now()) {
  const { latest, windows } = windowFeatures(snapshots, now), reasons = [];
  if (!latest) reasons.push('Zaman damgalı canlı istatistik akışı yok.');
  if (latest && (!latest.sourceAt || now - Date.parse(latest.sourceAt) > 90000 || Date.parse(latest.sourceAt) > now || !Number.isFinite(Date.parse(latest.sourceAt)))) reasons.push('Kaynak olay zamanı yok veya veri gecikmiş.');
  if (latest?.sourceAt && Date.parse(latest.sourceAt) > Date.parse(latest.receivedAt)) reasons.push('Kaynak/alım zaman sıralaması tutarsız.');
  if (latest && (now - Date.parse(latest.receivedAt) > 90000 || !['1H', '2H'].includes(latest.status))) reasons.push('Maç akışı güncel ve oyun halinde değil.');
  if (!windows[10] || !windows[5] || !windows[3] || !windows[1]) reasons.push('Kesintisiz 10 dakikalık pencere henüz oluşmadı.');
  if (!model?.calibrated || !model?.validation?.outOfSample || !model?.validation?.datasetHash || !Number.isFinite(model?.validation?.brier) || !Number.isFinite(model?.validation?.logLoss)) reasons.push('Geçmiş canlı olaylarla doğrulanmış ve kalibre edilmiş model yok.');
  const keys = ['shotsOnTarget', 'shots', 'corners', 'xg'];
  if (windows[5] && keys.some(k => windows[5][k] === null)) reasons.push('Gol penceresi için gereken istatistikler eksik veya sayaçlar tutarsız.');
  if (!Number.isInteger(model?.horizonMinutes) || model.horizonMinutes < 1 || model.horizonMinutes > 10) reasons.push('Doğrulanmış tahmin ufku yok.');
  if (!Number.isFinite(model?.intercept) || keys.some(k => !Number.isFinite(model?.coefficients?.[k]))) reasons.push('Model katsayıları eksik veya geçersiz.');
  if (reasons.length) return { eligible: false, probability: null, reasons, windows, receivedAt: latest?.receivedAt ?? null, sourceAt: latest?.sourceAt ?? null };
  const z = model.intercept + keys.reduce((sum, key) => sum + model.coefficients[key] * windows[5][key], 0);
  if (!Number.isFinite(z)) return { eligible: false, probability: null, reasons: ['Model katsayıları geçersiz.'], windows };
  return { eligible: true, probability: 1 / (1 + Math.exp(-z)), reasons: [], horizonMinutes: model.horizonMinutes, windows,
    sourceLatencyMs: Date.parse(latest.receivedAt) - Date.parse(latest.sourceAt), processingLatencyMs: now - Date.parse(latest.receivedAt) };
}
