export function scheduleSlots(now, windows, {includeUpcoming=false}={}) {
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const parts = Object.fromEntries(local.map(p => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`, time = `${parts.hour}:${parts.minute}`;
  const monday = new Date(`${date}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const slots = [{ key: `daily:${date}`, date, days: 1, label: 'Günlük analiz' }, { key: `weekly:${monday.toISOString().slice(0,10)}`, date, days: 7, label: 'Haftalık analiz' }];
  for (const window of windows) {
    const [from, to] = window.split('–');
    if (from === to) continue;
    if ((from < to ? time >= from && time < to : time >= from || time < to) || (includeUpcoming&&time<from)) {
      const anchor = new Date(`${date}T00:00:00Z`); if (from > to && time < to) anchor.setUTCDate(anchor.getUTCDate() - 1);
      slots.push({ key: `window:${anchor.toISOString().slice(0,10)}:${window}`, date:anchor.toISOString().slice(0,10), days: from<to?1:2, label: `${window} analiz`, window });
    }
  }
  return slots;
}
