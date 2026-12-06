export function systemHealth({fixtures,validations,bridge,telegram,autostart,notifications,deliveryCount,heartbeat,now=Date.now()}){
  const current=fixtures.filter(f=>f.provider==='football-data'),finished=current.filter(f=>f.status==='FT'&&Number.isInteger(f.homeGoals)&&Number.isInteger(f.awayGoals));
  const fresh=current.some(f=>Number.isFinite(Date.parse(f.fetchedAt))&&now-Date.parse(f.fetchedAt)<3600000);
  const approved=validations.filter(v=>v.eligible&&(!v.scope.bridgeId||v.scope.bridgeId===bridge?.id)&&now-Date.parse(v.generatedAt)<30*86400000).length;
  const leagues=bridge?.leagues??[],linked=leagues.reduce((n,l)=>n+l.linkedRows,0),mappedTeams=leagues.reduce((n,l)=>n+l.mappedTeams,0);
  const completeLeagues=leagues.filter(l=>l.currentTeams>0&&l.mappedTeams===l.currentTeams).length;
  return [
    {id:'data',title:'Gerçek maç verisi',state:fresh?'working':'waiting',detail:`${finished.length} tamamlanmış sonuç, ${current.length-finished.length} diğer fikstür. ${fresh?'Son alım güncel.':'Son saat içinde yeni alım doğrulanmadı.'}`},
    {id:'archive',title:'Arşiv eşleştirmesi',state:linked?'partial':'waiting',detail:`${completeLeagues} ligde güncel takımların tamamı eşleşti: ${mappedTeams} takım kimliği, ${linked} eski maç. Diğer tarihsel takımlar ayrı arşiv kimlikleriyle tutuluyor.`},
    {id:'models',title:'Tahmin yayın durumu',state:approved?'working':'waiting',detail:`${approved} model yayın koşulunu geçti. ${approved?'Yalnız geçerli liglerde otomatik tahmin açık.':'100 bağımsız test ve diğer kalite koşulları değişmedi; nedenler lig satırlarında.'}`},
    {id:'telegram',title:'Telegram iletimi',state:telegram.tokenConfigured&&telegram.distinctChannels?'ready':'waiting',detail:`${deliveryCount} gerçek tahmin teslim kaydı. Bağlantı hazır olması model onayı değildir; geçersiz analiz gönderilmez.`},
    {id:'radar',title:'Canlı Gol Radarı',state:'blocked',detail:'Eksik: kaynak zamanlı canlı şut/isabet/korner/xG serisi, 1–3–5–10 dakika geçmişi ve doğrulanmış canlı gol modeli. Gecikmeli skor gol baskısı değildir.'},
    {id:'notifications',title:'Site içi bildirimler',state:'working',detail:`${notifications.filter(n=>!n.read).length} okunmamış bildirim; okunma durumu yerelde kalıcı.`},
    {id:'worker',title:'Otomatik analiz işleyicisi',state:heartbeat&&now-Date.parse(heartbeat.createdAt)<180000?(heartbeat.status==='partial'?'partial':'working'):'waiting',detail:heartbeat?`Son döngü: ${new Date(heartbeat.createdAt).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})}. Durum: ${heartbeat.status}.`:'Henüz tamamlanmış otomatik döngü yok.'},
    {id:'startup',title:'Windows otomatik başlangıç',state:autostart?.installed&&autostart?.tested?'ready':'waiting',detail:autostart?.installed?`Yöntem: ${autostart.method==='scheduled-task'?'Windows Görev Zamanlayıcı':autostart.method}. Kullanıcı oturumunda, yönetici yetkisi ve kayıtlı parola olmadan. ${autostart.tested?'Başlatma testi yapıldı.':'Başlatma testi bekliyor.'}`:'Otomatik başlangıç kaydı doğrulanmadı; yerel başlatıcı kullanılabilir.'}
  ];
}
