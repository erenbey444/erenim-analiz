import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import XLSX from 'xlsx';

const read = name => readFileSync(new URL('../public/greyhound/' + name, import.meta.url), 'utf8');
const html = read('index.html');
const fixture = (id, odds, first, second, fields = {}) => ({
  id, odds, first, second, date: '20/09/2026', time: '15:28', fc: 20, status: 'Excel kaydı', ...fields
});
function page(t) {
  const { window } = new JSDOM(html, {
    runScripts: 'dangerously', url: 'https://www.erenimanaliz.com/#analysis',
    beforeParse(w) { w.scrollTo = () => {}; w.setImmediate = setImmediate; w.clearImmediate = clearImmediate; }
  });
  t.after(() => window.close());
  window.eval(read('combinations.js'));
  const find = selector => window.document.querySelector(selector);
  const cards = () => [...window.document.querySelectorAll('.combo-card')];
  return { window, find, cards };
}

test('real search runs both analyses and automatically scans 63 combinations', t => {
  const { window, find, cards } = page(t);
  ['5.10', '5.70', '4.60', '6.30', '6.90', '4.00'].forEach((odds, index) => { find('#odd-' + index).value = odds; });
  find('#search-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.match(find('#combination-summary').textContent, /63 benzersiz kombinasyon.*220 uygun arşiv yarışı/);
  assert.equal(cards().length, 63);
  assert.match(find('#result-count').textContent, /TAM.*KISMİ/);
  find('#clear').click();
  assert.equal(cards().length, 0);
});

test('multiplicity, finish order, alternative dogs and distinct race counts', t => {
  const { window, find, cards } = page(t);
  const odds = ['5.10', '5.10', '4.00', '6.30', '5.70', '6.90'];
  const a = fixture('101', ['6.30', '5.10', '4.00', '8.00', '5.10', '5.70'], 2, 3);
  const b = fixture('102', ['8.00', '6.30', '5.10', '5.70', '4.00', '6.90'], 5, 3);
  const c = fixture('103', a.odds, 4, 2);
  const repeatedPair = fixture('104', a.odds, 2, 5);
  const matchingPair = fixture('105', a.odds, 5, 3);
  const later = fixture('106', a.odds, 4, 3, { date: '21/09/2026' });
  const excluded = [
    fixture('107', a.odds, 4, 3, { status: 'İnceleme gerekli' }),
    fixture('108', a.odds, 4, 3, { fc: null }),
    fixture('109', a.odds, 4, 3, { dateProvisional: true }),
    fixture('110', a.odds, 4, 3, { date: '31/09/2026' }),
    fixture('111', a.odds, 4, 3, { time: '' }),
    fixture('112', a.odds, 4, 3, { status: 'OCR tamamlandı' })
  ];
  window.GreyhoundCombinations.update(odds, [a, b, c, a, repeatedPair, matchingPair, later, ...excluded]);
  assert.match(find('#combination-summary').textContent, /47 benzersiz kombinasyon/);
  const byOdds = key => cards().find(card => card.querySelector('summary strong').textContent === key);
  assert.match(byOdds('5.10 + 5.10').textContent, /5 eşleşen yarış/);
  const doubled = byOdds('5.10 + 5.10');
  assert.match(doubled.textContent, /1 × 2 veya 2 × 1/);
  assert.match(doubled.textContent, /1 × 3 veya 2 × 3/);
  assert.match(byOdds('4.00 + 5.10').textContent, /4.00 × 5.10.*3 × 1 veya 3 × 2/);
  const end = find('#combination-end');
  end.value = '2026-09-20';
  end.dispatchEvent(new window.Event('input'));
  assert.match(find('#combination-summary').textContent, /5 uygun arşiv yarışı/);
  const shared = [...window.document.querySelectorAll('.combo-group')].at(-1);
  const commonRow = [...shared.querySelectorAll('tbody tr')].find(row => row.querySelector('button').textContent.startsWith('5.10 × 4.00'));
  assert.equal(commonRow.cells[2].textContent, '2');
  const minimum = find('#combination-minimum');
  minimum.value = '6';
  minimum.dispatchEvent(new window.Event('input'));
  assert.equal(cards().length, 0);
  assert.equal(find('#combination-export').disabled, true);
});

test('race details and filtered Excel include the exact historical result and an unmapped pair', async t => {
  const { window, find } = page(t);
  const race = fixture('201', ['5.10', '4.00', '8.00', '6.30', '5.70', '6.90'], 3, 2);
  window.GreyhoundCombinations.update(['5.10', '4.00', '4.60', '6.30', '5.70', '6.90'], [race]);
  assert.match(find('#combination-results').textContent, /Eşleştirilemedi · 8.00 mevcut yarışta yok/);
  const dialog = find('#combination-dialog');
  dialog.showModal = () => { dialog.open = true; };
  find('[data-combo-races]').click();
  assert.equal(dialog.open, true);
  assert.match(dialog.textContent, /#201.*20\/09\/2026.*15:28/);
  assert.match(dialog.textContent, /Birinci 3\. tazı · İkinci 2\. tazı · FC 20.00/);

  const file = new Promise((resolve, reject) => {
    window.URL.createObjectURL = blob => {
      const reader = new window.FileReader();
      reader.onload = () => resolve(Buffer.from(reader.result));
      reader.onerror = reject;
      reader.readAsArrayBuffer(blob);
      return 'blob:report';
    };
  });
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = () => {};
  find('#combination-export').click();
  const workbook = XLSX.read(await file, { type: 'buffer' });
  assert.deepEqual(workbook.SheetNames, ['Kombinasyon Özeti', 'Ortak Sonuçlar', 'Yarış Ayrıntıları']);
  const races = XLSX.utils.sheet_to_json(workbook.Sheets['Yarış Ayrıntıları']);
  assert.equal(races.length, 31);
  assert.ok(races.every(row => row['Race ID'] === '201' && row['Birinci tazı'] === 3 && row.FC === 20));
  const archiveFile = new Promise(resolve => {
    window.URL.createObjectURL = blob => {
      const reader = new window.FileReader();
      reader.onload = () => resolve(Buffer.from(reader.result));
      reader.readAsArrayBuffer(blob);
      return 'blob:archive';
    };
  });
  find('#export-admin').click();
  assert.deepEqual(XLSX.read(await archiveFile).SheetNames, ['Yarış Arşivi']);
});
