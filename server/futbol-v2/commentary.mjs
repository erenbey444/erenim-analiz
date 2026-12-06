// Reproducible Turkish commentary. No language-model API, invented formation or odds.
export function matchCommentary(fixture, analysis) {
  const evidence=analysis.evidence, sections=[], limitations=[];
  for(const [name,forms,venue,label] of [[fixture.home,evidence.homeForm,evidence.homeVenue,'iç saha'],[fixture.away,evidence.awayForm,evidence.awayVenue,'deplasman']]){
    const recent=forms[10];
    if(!recent?.count){limitations.push(`${name}: yeterli yakın geçmiş yok.`);continue;}
    sections.push({title:`${name} · hücum ve savunma`,text:`Son ${recent.count} maçta ${recent.points} puan (${(recent.points/recent.count).toFixed(2)} puan/maç). Atılan gol ${recent.scored.toFixed(2)}, yenilen gol ${recent.conceded.toFixed(2)} / maç. ${venue.count} ${label} örneğinde atılan ${venue.scored?.toFixed(2)??'—'}, yenilen ${venue.conceded?.toFixed(2)??'—'} gol / maç.`,kind:'observed'});
  }
  const h=evidence.homeVenue,a=evidence.awayVenue,scenarios=[];
  if(h.count>=5&&a.count>=5){
    const homeExposure=(h.scored+a.conceded)/2,awayExposure=(a.scored+h.conceded)/2;
    scenarios.push({title:'Saha koşullarına göre gol üretimi',text:`Ev sahibinin iç saha hücum ortalaması ${h.scored.toFixed(2)}, rakibin deplasmanda yediği ${a.conceded.toFixed(2)}. Deplasman ekibinin hücum ortalaması ${a.scored.toFixed(2)}, ev sahibinin yediği ${h.conceded.toFixed(2)}. ${Math.abs(homeExposure-awayExposure)<.15?'Bu basit karşılaştırma belirgin bir taraf ayrımı göstermiyor.':`${homeExposure>awayExposure?fixture.home:fixture.away} tarafında bu iki ortalamanın ortak seviyesi daha yüksek.`} Rakip gücü ve kadro farkları bu karşılaştırmada ayrıştırılmadı.`,kind:'conditional'});
    scenarios.push({title:'İlk gol sonrası senaryo',text:'Öne geçen takımın oyun temposunu değiştirmesi olası senaryolardan biridir. İlk gol zamanı ve skor durumuna göre olay geçmişi bulunmadığından bu maçta gerçekleşme sıklığı, pres düzeyi veya gol olasılığı atanmadı.',kind:'conditional'});
  }
  for(const text of analysis.tactical.evidence)sections.push({title:'Sağlayıcıdan doğrulanan bilgi',text,kind:'observed'});
  limitations.push('Sonuç ve gol ortalamaları; topa sahip olma, pres, geçiş oyunu veya diziliş kanıtı değildir.');
  if(analysis.tactical.missing.length)limitations.push('Doğrulanmış kadro, oyuncu uygunluğu, teknik direktör ve olay verileri eksikse oyun anlayışı hakkında kesin yorum yapılmaz.');
  return {engine:'evidence-templates-tr-v1',sections,scenarios,limitations};
}
