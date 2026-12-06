import { readFile, readdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { openSync,closeSync } from 'node:fs';
import path from 'node:path';
import { LocalStore } from './store.mjs';
import { Providers, istanbulDate, validDate } from './providers.mjs';
import { analyzeFixture } from './model.mjs';
import { assessRadar } from './radar.mjs';
import { queueTelegram, telegramStatus } from './telegram.mjs';
import { loadOpenSeason, OPEN_LEAGUES } from './open-data.mjs';
import { scheduleSlots } from './schedule.mjs';
import { FootballData } from './football-data.mjs';
import { validateLeague, applyValidation } from './validation.mjs';
import { TelegramDelivery } from './delivery.mjs';
import { buildArchiveBridge, reconcileOpenHistory } from './archive-bridge.mjs';
import { systemHealth } from './system-health.mjs';
import { matchCommentary } from './commentary.mjs';
import { OpenLiga } from './openliga.mjs';
import {PitchAPI} from './pitchapi.mjs';
import {validationChecks} from './validation-checks.mjs';
import {buildPublicSnapshot} from './public-snapshot.mjs';
import {publishFeed} from './feed-publisher.mjs';
import {preferredFixtures} from './fixture-selection.mjs';
import {pitchEvidence} from './pitch-evidence.mjs';

export class FootballService {
  constructor(root, options = {}) {
    this.root = root; this.store = options.store ?? new LocalStore(path.join(root, '.local/futbol-v2/platform.sqlite'));
    this.env = { ...(options.env ?? process.env), FOOTBALL_V2_API_FOOTBALL_PAUSED:'true' };
    this.providers = new Providers(this.store, { ...options, env:this.env });
    this.footballData = new FootballData(this.store, { ...options, env:this.env });
    this.openLiga = new OpenLiga(this.store, options);
    this.pitch = new PitchAPI(this.store,{...options,env:this.env});
    this.delivery=new TelegramDelivery(this.store,this.env,{fetcher:options.fetcher??fetch});
    this.fixtures = new Map(); this.historyPromise = null; this.busy = false;this.analysisCache=new Map();
    this.refreshFixtures();
  }
  refreshFixtures(){const revision=this.store.fixtureRevision();if(this.fixtureRevision===revision)return;for(const fixture of this.store.fixtures())this.fixtures.set(fixture.id,fixture);this.fixtureRevision=revision;}
  modelReports(){const revision=`${this.store.eventRevision('model-validation')}:${this.bridgeCache?.value?.id??''}`;if(this.modelCache?.revision===revision)return this.modelCache.rows;const seen=new Set(),bridgeId=this.bridgeCache?.value?.id,rows=this.store.events('model-validation',200).filter(r=>{if(!['football-data','pitchapi'].includes(r.scope.provider)||(r.scope.provider==='football-data'&&bridgeId&&r.scope.bridgeId!==bridgeId))return false;const key=`${r.scope.provider}:${r.scope.leagueId??r.scope.league}`;if(seen.has(key))return false;seen.add(key);return true;});for(const row of rows)row.checks=validationChecks(row);this.modelCache={revision,rows};return rows;}
  async archive() {
    const root = path.join(this.root, '.local/futbol-v2/archive');
    try {
      const directories = (await readdir(root)).filter(n => n.endsWith('-v1.1.0')).sort().reverse();
      if (!directories.length) return null;
      const directory = path.join(root, directories[0]);
      const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
      return { directory, manifest };
    } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }
  async history() {
    if (!this.historyPromise) this.historyPromise = (async () => {
      const archive = await this.archive(); if (!archive) return [];
      const bytes = await readFile(path.join(archive.directory, 'core-results.jsonl.gz'));
      if (createHash('sha256').update(bytes).digest('hex') !== archive.manifest.outputs['core-results.jsonl.gz'].sha256) throw new Error('Araştırma veri kümesi bütünlük kontrolü başarısız.');
      return gunzipSync(bytes).toString('utf8').trim().split('\n').map(JSON.parse);
    })().catch(e => { this.historyPromise = null; throw e; });
    const archive = await this.historyPromise;
    const imported = [...this.fixtures.values()].filter(f => f.provider === 'api-football' && f.status === 'FT' && Number.isInteger(f.homeGoals) && Number.isInteger(f.awayGoals) && f.homeGoals >= 0 && f.awayGoals >= 0);
    // Provider-ID history stays separate from unresolved text-based research history.
    return { archive, imported };
  }
  async bootstrap() {
    this.refreshFixtures();
    const archive = await this.archive();
    let autostart=null;try{autostart=JSON.parse((await readFile(path.join(this.root,'.local/futbol-v2/autostart.json'),'utf8')).replace(/^\uFEFF/,''));}catch{}
    let release=null;try{const info=JSON.parse(await readFile(path.join(this.root,'.local/futbol-v2/release-latest.json'),'utf8'));release={preparedAt:info.preparedAt,matches:info.matches,mode:info.mode,productionDeployed:false};}catch{}
    let liveRelease=null;try{liveRelease=JSON.parse(await readFile(path.join(this.root,'.local/futbol-v2/live-release.json'),'utf8'));}catch{}
    const activeBridge=await this.bridge();
    const {rows:bridgeRows,supplemental,...bridgeInfo}=activeBridge;
    const bridge={...bridgeInfo,historyRows:bridgeRows.length,supplemental:{reports:supplemental.reports,added:supplemental.rows.length}};
    const validations=this.modelReports(),telegram=telegramStatus(this.env),notifications=this.store.notifications();
    const seenReports=new Set(), activeProvider=this.footballData.configured?'football-data':'openfootball';
    const reports=this.store.events('analysis-report',100).filter(r=>{
      if(!r.key.startsWith(`freshness-v3:${activeProvider}:`))return false;
      const key=`${r.date}:${r.label}`;if(seenReports.has(key))return false;seenReports.add(key);return true;
    }).slice(0,12);
    return { now: new Date().toISOString(), date: istanbulDate(), environment: 'local-isolated', productionWrites: false, realTelegramSending: Boolean(this.env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN),
      providers: { apiFootball: this.providers.configured, apiFootballPaused:true, footballData:this.footballData.configured, usedToday: this.providers.usage(), dailyBudget: this.store.settings().dailyBudget, apiMode: this.footballData.configured ? 'football-data' : 'openfootball' },
      archive: archive ? { rows: archive.manifest.acceptedRows, latest: archive.manifest.latest, benchmark: archive.manifest.benchmark } : null,
      settings: this.store.settings(), notifications: this.store.notifications(), metrics: this.store.metrics(),
      initialFixtures:preferredFixtures([...this.fixtures.values()],validations,istanbulDate(),istanbulDate(Date.now()+7*86400000)),
      telegram: { ...telegramStatus(this.env), connection:this.store.events('telegram-connection',1)[0]??null }, outbox: this.store.events('telegram-outbox', 50), jobs: this.store.events('job', 30),
      logs: this.store.events('error', 20), radar: this.radarOverview(), reports, scoreFeed:this.store.events('openliga-feed',1)[0]??null,
      pitchapi:{configured:this.pitch.configured,lastCollection:this.store.events('pitch-collection',1)[0]??null,snapshots:this.store.events('pitch-live',1000).length},
      validation:validations, deliveries:this.store.events('telegram-delivery',20), bridge,autostart,release,liveRelease,publicFeed:this.store.events('public-feed',1)[0]??null,radarResearch:this.store.events('radar-research',1)[0]??null,
      systems:systemHealth({fixtures:[...this.fixtures.values()],validations,bridge,telegram,autostart,notifications,heartbeat:this.store.events('worker-heartbeat',1)[0]??null,deliveryCount:this.store.events('telegram-delivery',10000).filter(r=>r.status==='sent').length}),
      readiness: { prematch: 'Zaman sıralı doğrulama ve kalibrasyon laboratuvarı hazır. Yalnız geçerli onaylı model otomatik gönderilir.', radar: 'Canlı olay geçmişi ve doğrulanmış model bekleniyor; veri olmayan maçta gol tahmini yok.',
        worker: 'Yerel sunucu ve worker birlikte çalışır. Windows başlangıç görevinin doğrulanmış durumu yukarıdaki sistem kartında gösterilir; bilgisayar açık kalmalı.' } };
  }
  radarOverview() {
    const events = this.store.events('live-snapshot', 5000).reverse(), byFixture = new Map();
    const mappings = { shots: 'Total Shots', shotsOnTarget: 'Shots on Goal', corners: 'Corner Kicks', xg: 'expected_goals' };
    for (const e of events) {
      const snapshot = { receivedAt: e.receivedAt, sourceAt: e.sourceAt, status: e.status };
      for (const [key, type] of Object.entries(mappings)) {
        const values = (e.statistics ?? []).map(side => side.statistics?.find(s => s.type === type)?.value);
        snapshot[key] = values.length === 2 && values.every(v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) ? values.reduce((sum, v) => sum + Number(v), 0) : null;
      }
      const list = byFixture.get(e.fixtureId) ?? []; list.push(snapshot); byFixture.set(e.fixtureId, list);
    }
    const pitchEvents=this.store.events('pitch-live',5000).reverse();
    for(const snapshot of pitchEvents){const list=byFixture.get(snapshot.fixtureId)??[];list.push(snapshot);byFixture.set(snapshot.fixtureId,list);}
    const tracked = [...byFixture.entries()].sort((a,b)=>Date.parse(a[1].at(-1)?.receivedAt??0)-Date.parse(b[1].at(-1)?.receivedAt??0));
    const overview=assessRadar(tracked.at(-1)?.[1]??[],null);
    const fresh=[...events,...pitchEvents].sort((a,b)=>Date.parse(b.receivedAt)-Date.parse(a.receivedAt)).find(e=>e.sourceAt&&Date.now()-Date.parse(e.sourceAt)>=0&&Date.now()-Date.parse(e.sourceAt)<=90000);
    const labels={shots:'Toplam şut',shotsOnTarget:'İsabetli şut',corners:'Korner',xg:'Şut bazlı xG'};
    const requirements=[...Object.entries(mappings).map(([id,type])=>({id,label:labels[id],available:Boolean(fresh?.statistics?.length===2&&fresh.statistics.every(side=>{const v=side.statistics?.find(s=>s.type===type)?.value;return v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0;}))})),{id:'timestamp',label:'90 saniyeden yeni kaynak zaman damgası',available:Boolean(fresh)},{id:'windows',label:'1 / 3 / 5 / 10 dakikalık kesintisiz geçmiş',available:Boolean(fresh&&[1,3,5,10].every(n=>overview.windows[n]))},{id:'model',label:'Bağımsız testten geçmiş canlı gol modeli',available:false}];
    for(const requirement of requirements)if(fresh?.provider==='pitchapi'&&Object.hasOwn(mappings,requirement.id))requirement.available=Number.isFinite(fresh[requirement.id]);
    return { ...overview, collectedSnapshots: events.length+pitchEvents.length,requirements,
      trackedMatches: tracked.map(([id, snapshots]) => ({ id, snapshotCount: snapshots.length, ...assessRadar(snapshots, null) })) };
  }
  async listFixtures(date, days = 1, provider = 'auto') {
    if (!validDate(date) || !Number.isInteger(days) || days < 1 || days > 7) throw new Error('Tarih/aralık geçersiz (1–7 gün).');
    if (!['auto', 'football-data', 'openfootball', 'api-football', 'sahadan'].includes(provider)) throw new Error('Sağlayıcı geçersiz');
    const fixtures = [], errors = []; let fetchedAt = null, warning = null;
    const actual = provider === 'auto' ? this.footballData.configured ? 'football-data' : 'openfootball' : provider;
    if (actual === 'football-data') {
      const result = await this.footballData.fixtures(date, days);
      for(const fixture of result.fixtures) this.fixtures.set(fixture.id,fixture);
      return {...result,fixtures:preferredFixtures([...this.fixtures.values()],this.modelReports(),date,istanbulDate(Date.parse(date)+days*86400000))};
    }
    if (actual === 'openfootball') {
      const until = new Date(Date.parse(date) + (days - 1) * 86400000).toISOString().slice(0,10);
      return { fixtures: [...this.fixtures.values()].filter(f => f.provider === 'openfootball' && f.date >= date && f.date <= until), fetchedAt: this.store.events('open-sync', 1)[0]?.createdAt ?? null,
        warning: 'CC0 OpenFootball: canlı istatistik ve kesin saat dilimi yok. Yönetici panelinden ücretsiz veriyi güncelleyin.', errors: [], provider: actual, requestedDate: date };
    }
    const settings = this.store.settings();
    for (let i = 0; i < days; i++) {
      const day = new Date(Date.parse(date) + i * 86400000).toISOString().slice(0, 10);
      try {
        const result = actual === 'api-football' ? await this.providers.fixtures(day) : await this.providers.sahadan(day);
        const selected = result.fixtures.filter(f => !settings.leagues.length || settings.leagues.includes(f.leagueId));
        for (const f of selected) { this.fixtures.set(f.id, f); this.store.settle(f); }
        fixtures.push(...selected); fetchedAt = result.fetchedAt; warning = result.warning;
      } catch (e) { errors.push(`${day}: ${e.message}`); this.store.event('error', { module: 'fixtures', message: e.message }); }
    }
    return { fixtures, fetchedAt, warning, errors, provider: actual, requestedDate: date };
  }
  async analysis(id, withDetails = false) {
    this.refreshFixtures();
    const fixture = this.fixtures.get(id);
    if (!fixture) throw new Error('Maç önce fikstür listesinden yüklenmeli.');
    if(fixture.provider==='football-data')await this.bridge();
    const report=this.modelReports().find(r=>r.scope.provider===fixture.provider && r.scope.leagueId===fixture.leagueId);
    const cacheKey=`${id}:${this.store.fixtureFeatureRevision()}:${report?.id??'none'}`,cached=this.analysisCache.get(cacheKey);
    if(!withDetails&&cached&&cached.until>Date.now()&&!(cached.futureKickoff&&Date.parse(fixture.kickoff)<=Date.now()))return {...cached.value,fixture};
    let details=fixture.details;
    if(fixture.provider==='pitchapi'){
      const cached=this.store.events('pitch-details',200).find(e=>e.fixtureId===fixture.id);
      const raw=withDetails?await this.pitch.details(fixture.providerId):cached?.details;
      if(withDetails)this.store.event('pitch-details',{fixtureId:fixture.id,details:raw});
      if(raw)details=pitchEvidence(raw);
    }else if(withDetails)details=await this.providers.details(fixture);
    let history;
    if(fixture.provider==='football-data')history=await this.footballHistory();
    else if (fixture.provider==='pitchapi') history=this.pitchHistory(fixture.leagueId);
    else if (fixture.provider==='openfootball') history=[...this.fixtures.values()].filter(f => f.provider === fixture.provider && f.status === 'FT' && Number.isInteger(f.homeGoals) && Number.isInteger(f.awayGoals));
    else {const loaded=await this.history();if(!loaded?.archive)throw new Error('Araştırma arşivi bulunamadı.');history=fixture.provider==='api-football'?loaded.imported:loaded.archive;}
    if(fixture.provider==='football-data')history=history.filter(r=>r.leagueId===fixture.leagueId&&r.date<fixture.date).sort((a,b)=>a.date.localeCompare(b.date)).slice(-1800);
    const raw = analyzeFixture({ ...fixture, details }, history);
    const result=applyValidation(raw,fixture,history,report);
    const sourceAge=Date.now()-Date.parse(fixture.fetchedAt);
    if(result.publishEligible&&(!Number.isFinite(sourceAge)||sourceAge<0||sourceAge>900000)){result.publishEligible=false;result.status='research';result.missing=['Fikstür kaynağı güncel değil; yeniden alım gerekiyor.'];}
    result.commentary=matchCommentary(fixture,result);
    const value={ fixture, analysis: result, details: details ?? null };
    if(!withDetails&&!result.publishEligible){this.analysisCache.set(cacheKey,{until:Date.now()+60000,value,futureKickoff:Date.parse(fixture.kickoff)>Date.now()});if(this.analysisCache.size>500)this.analysisCache.delete(this.analysisCache.keys().next().value);}
    return value;
  }
  async bridge() {
    this.refreshFixtures();
    const current=[...this.fixtures.values()].filter(f=>f.provider==='football-data'&&f.status==='FT'&&Number.isInteger(f.homeGoals)&&Number.isInteger(f.awayGoals));
    const open=[...this.fixtures.values()].filter(f=>f.provider==='openfootball'&&f.status==='FT');
    const stamp=`${istanbulDate()}:${this.store.fixtureFeatureRevision()}`;
    if(this.bridgeCache?.stamp===stamp)return this.bridgeCache.value;
    const {archive}=await this.history(),cutoff=(archive??[]).reduce((max,r)=>r.date>max?r.date:max,'');
    const supplemental=reconcileOpenHistory(open,current,{asOf:istanbulDate(),proofCutoff:cutoff});
    const value=buildArchiveBridge(archive??[],[...current,...supplemental.rows],{asOf:istanbulDate()});value.supplemental=supplemental;
    const {rows,...summary}=value;
    this.store.event('archive-bridge',{...summary,supplemental:{reports:supplemental.reports,added:supplemental.rows.length},historyRows:rows.length},`archive-bridge:${value.id}`);
    this.bridgeCache={stamp,value};return value;
  }
  async footballHistory() {
    this.refreshFixtures();const key=`${istanbulDate()}:${this.store.fixtureFeatureRevision()}`;
    if(this.footballHistoryCache?.key===key)return this.footballHistoryCache.value;
    const current=[...this.fixtures.values()].filter(f=>f.provider==='football-data'&&f.status==='FT'&&f.date<istanbulDate()&&Number.isInteger(f.homeGoals)&&Number.isInteger(f.awayGoals));
    const bridge=await this.bridge(),value=[...bridge.rows,...bridge.supplemental.rows,...current];this.footballHistoryCache={key,value};return value;
  }
  pitchHistory(leagueId) {
    const excluded=new Set(this.store.events('training-exclusion',10000).map(r=>r.fixtureId));
    return [...this.fixtures.values()].filter(f=>f.provider==='pitchapi'&&(!leagueId||f.leagueId===leagueId)&&!excluded.has(f.id)&&f.status==='FT'&&Number.isInteger(f.homeGoals)&&Number.isInteger(f.awayGoals));
  }
  async validateModels() {
    const bridge=await this.bridge(), all=await this.footballHistory();
    const groups=new Map();
    for(const fixture of all)if(fixture.provider==='football-data' && fixture.status==='FT' && Number.isInteger(fixture.homeGoals) && Number.isInteger(fixture.awayGoals)){
      const key=fixture.leagueId,group=groups.get(key)??[];group.push(fixture);groups.set(key,group);
    }
    const reports=[];
    for(const [leagueId,rows] of groups)reports.push(validateLeague(rows,{asOf:istanbulDate(),scope:{provider:'football-data',leagueId,league:rows[0].league,bridgeId:bridge.id},bridgeCutoff:bridge.cutoff||null}));
    const pitchGroups=new Map();
    for(const row of this.pitchHistory()){const group=pitchGroups.get(row.leagueId)??[];group.push(row);pitchGroups.set(row.leagueId,group);}
    for(const [leagueId,rows]of pitchGroups)if(rows.length>=100)reports.push(validateLeague(rows,{asOf:istanbulDate(),scope:{provider:'pitchapi',leagueId,league:rows[0].league}}));
    for(const report of reports)this.store.event('model-validation',report,`validation:${report.id}`);
    return {reports,approved:reports.filter(r=>r.eligible).length,note:'Kalibrasyon yalnız önceki blokta seçildi; son test bloğu ayara dahil edilmedi. Arşiv sonucu güncel sağlayıcı yetkisi vermez.'};
  }
  startValidation() {
    const recent=this.store.events('job',100).find(r=>r.kind==='model-validation');
    if(recent?.status==='running'&&Number.isInteger(recent.pid)){try{process.kill(recent.pid,0);return {started:false,status:'running',jobId:recent.jobId};}catch{}}
    const jobId=randomUUID(), log=openSync(path.join(this.root,'.local/futbol-v2/model-validation.log'),'a');let child;
    try{child=spawn(process.execPath,[path.join(this.root,'scripts/futbol-v2/validate-models.mjs'),'--job-id',jobId,'--quiet'],{cwd:this.root,windowsHide:true,stdio:['ignore',log,log]});}finally{closeSync(log);}
    this.store.event('job',{kind:'model-validation',status:'running',jobId,pid:child.pid});
    child.once('error',()=>{try{this.store.event('job',{kind:'model-validation',status:'failed',jobId,message:'Yerel model işi başlatılamadı.'});}catch{}});child.unref();
    return {started:true,status:'running',jobId};
  }
  async researchExample() {
    const loaded = await this.history();
    const row = loaded?.archive?.findLast(r => r.date === '2026-09-15' && r.league === 'Arjantin Premier Lig');
    if (!row) throw new Error('Uygun gerçek tarihsel araştırma kaydı yok.');
    const fixture = { ...row, id: `archive:${row.sourceRow}`, provider: 'archive', status: 'FT', kickoff: null };
    this.fixtures.set(fixture.id, fixture);
    return this.analysis(fixture.id);
  }
  configure(input) {
    const prior = this.store.settings(), allowed = ['leagues', 'pollSeconds', 'dailyBudget', 'notificationsEnabled', 'prematchEnabled', 'timeWindows'];
    if (Object.keys(input).some(k => !allowed.includes(k))) throw new Error('İzin verilmeyen ayar. Radar doğrulaması yönetici anahtarıyla geçilemez.');
    const next = { ...prior, ...input };
    if (!Array.isArray(next.leagues) || next.leagues.length > 20 || next.leagues.some(x => !Number.isInteger(x) || x < 1)) throw new Error('En çok 20 sayısal lig ID girin.');
    if (!Number.isInteger(next.pollSeconds) || next.pollSeconds < 60 || next.pollSeconds > 3600) throw new Error('Yenileme 60–3600 saniye olmalı.');
    if (!Number.isInteger(next.dailyBudget) || next.dailyBudget < 1 || next.dailyBudget > 75000) throw new Error('Günlük bütçe 1–75000 olmalı.');
    if (typeof next.notificationsEnabled !== 'boolean' || typeof next.prematchEnabled !== 'boolean') throw new Error('Modül ayarları boolean olmalı.');
    if (!Array.isArray(next.timeWindows) || next.timeWindows.length > 12 || next.timeWindows.some(w => !/^([01]\d|2[0-3]):[0-5]\d–([01]\d|2[0-3]):[0-5]\d$/.test(w))) throw new Error('Saat aralıkları HH:MM–HH:MM biçiminde olmalı.');
    this.store.event('settings', { settings: next }); return next;
  }
  backfillPlan({ from, to, leagueIds }) {
    if (!validDate(from) || !validDate(to) || from > to || to >= istanbulDate()) throw new Error('Tamamlanmış günlerden geçerli aralık seçin.');
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    if (days > 7 || !Array.isArray(leagueIds) || !leagueIds.length || leagueIds.length > 5 || leagueIds.some(n => !Number.isInteger(n) || n < 1)) throw new Error('İş başına en çok 7 gün ve 1–5 lig seçin.');
    const calls = days * leagueIds.length;
    return { from, to, leagueIds, days, estimatedCalls: calls, remainingBudget: Math.max(0, this.store.settings().dailyBudget - this.providers.usage()),
      executable: this.providers.configured && calls <= this.store.settings().dailyBudget - this.providers.usage(),
      note: 'Yalnız sonuç fikstürü; olay/kadro/xG geçmişi için ayrı çağrılar gerekir. 16 Eylül sonrası 7 günlük parçalarla tamamlanır.' };
  }
  async backfill(input) {
    const plan = this.backfillPlan(input);
    if (!plan.executable) throw new Error('V2 anahtarı veya yeterli kota yok.');
    if (this.busy) throw new Error('Başka veri işi sürüyor.');
    this.busy = true; let count = 0;
    try {
      for (let i = 0; i < plan.days; i++) for (const league of plan.leagueIds) {
        const day = new Date(Date.parse(plan.from) + i * 86400000).toISOString().slice(0, 10);
        const result = await this.providers.fixtures(day, league);
        for (const f of result.fixtures) { this.fixtures.set(f.id, f); this.store.settle(f); count++; }
        this.store.event('job', { kind: 'backfill-page', date: day, league, count: result.fixtures.length, status: 'complete' });
      }
      this.store.addNotification({ title: 'Geçmiş veri işi tamamlandı', body: `${count} fikstür yerel veritabanına alındı.`, kind: 'system', fixtureId: null }, `backfill:${plan.from}:${plan.to}:${plan.leagueIds.join(',')}`);
      return { ...plan, count, status: 'complete' };
    } catch (e) { this.store.event('job', { kind: 'backfill', status: 'partial', from: plan.from, to: plan.to, message: e.message }); throw e; }
    finally { this.busy = false; }
  }
  async tick() {
    await this.openLiga.poll();
    let pitchError=false;
    if(this.pitch.configured){try{const result=await this.pitch.collect();this.store.event('pitch-collection',result);}catch{pitchError=true;this.store.event('pitch-collection',{status:'unavailable',note:'PitchAPI erişimi/kotası kontrol edilmeli; diğer kaynaklar çalışmaya devam ediyor.'});}}
    if(this.footballData.configured) {
      let historyChanged=false,dataError=null;
      try {
        const data=await this.listFixtures(istanbulDate(),7,'football-data');
        const codes=[...new Set(data.fixtures.filter(f=>f.status==='NS').map(f=>f.leagueCode))].filter(code=>!this.store.events('football-data-history',100).some(e=>e.code===code&&Date.now()-Date.parse(e.createdAt)<21600000)).slice(0,3);
        for(const code of codes) {
          const last=this.store.events('football-data-history',100).find(e=>e.code===code && Date.now()-Date.parse(e.createdAt)<21600000);
          if(last)continue;
          try {const result=await this.footballData.history(code);for(const fixture of result.fixtures){this.fixtures.set(fixture.id,fixture);this.store.settle(fixture);}this.store.event('football-data-history',{code,count:result.fixtures.length});historyChanged=historyChanged||result.fixtures.length>0;}
          catch(e){this.store.event('error',{module:'football-data-history',message:e.message});}
        }
      } catch(e) {dataError=e.message;this.store.event('error',{module:'football-data-worker',message:e.message});}
      const hasHistory=[...this.fixtures.values()].some(f=>f.provider==='football-data'&&f.status==='FT'&&Number.isInteger(f.homeGoals)&&Number.isInteger(f.awayGoals));
      if(hasHistory){const bridge=await this.bridge(),report=this.modelReports().find(r=>r.scope.provider==='football-data');if(historyChanged||!report||report.scope.bridgeId!==bridge.id)this.startValidation();}
      const reports=await this.scheduledReports();
      return {...reports,status:dataError||pitchError?'partial':reports.status,sourceError:dataError,delivery:await this.publishValidated({blockedProviders:[...(dataError?['football-data']:[]),...(pitchError?['pitchapi']:[])]})};
    }
    if (!this.providers.configured) return this.scheduledReports();
    const data = await this.listFixtures(istanbulDate(), 1, 'api-football');
    let analyzed = 0;
    if (this.store.settings().prematchEnabled) for (const fixture of data.fixtures.filter(f => f.status === 'NS').slice(0, 30)) {
      let result;
      try { result = await this.analysis(fixture.id); analyzed++; }
      catch (e) { this.store.event('error', { module: 'prematch', fixtureId: fixture.id, message: e.message }); continue; }
      if (result.analysis.publishEligible) {
        try {
          const predictionId = this.store.recordPrediction(fixture, result.analysis);
          if (this.store.settings().notificationsEnabled) this.store.addNotification({ title: 'Maç öncesi analiz', body: `${fixture.home} – ${fixture.away}`, kind: 'prematch', fixtureId: fixture.id }, predictionId);
          queueTelegram(this.store, 'prematch', { kind: 'prediction', fixtureId: fixture.id, publishEligible: true, text: `${fixture.home} – ${fixture.away}\nModel: ${result.analysis.model}` });
        } catch (e) { if (!e.message.includes('UNIQUE')) throw e; }
      }
    }
    let sampled = 0;
    for (const fixture of data.fixtures.filter(f => ['1H', '2H'].includes(f.status)).slice(0, 5)) {
      try {
        const statistics = await this.providers.api('fixtures/statistics', { fixture: String(fixture.providerId) });
        this.store.event('live-snapshot', { fixtureId: fixture.id, status: fixture.status, minute: fixture.minute,
          sourceAt: null, receivedAt: new Date().toISOString(), statistics }); sampled++;
      } catch (e) { this.store.event('error', { module: 'radar-collection', message: e.message }); }
    }
    const result = { status: data.errors.length ? 'partial' : 'complete', fixtures: data.fixtures.length, analyzed, sampled, errors: data.errors, note: 'Doğrulanmış model yokken tahmin ve Radar bildirimi yayımlanmaz.' };
    this.store.event('job', { kind: 'worker-tick', ...result }); await this.scheduledReports(); return result;
  }
  async syncPublic(){
    let config;try{config=JSON.parse(await readFile(path.join(this.root,'.local/futbol-v2/publishing.json'),'utf8'));}catch{return {status:'disabled'};}
    if(config.enabled!==true)return {status:'disabled'};
    const last=this.store.events('public-feed',1)[0];
    if(this.publishingBusy||(last&&Date.now()-Date.parse(last.createdAt)<(last.status==='published'?300000:900000)))return {status:'waiting'};
    this.publishingBusy=true;
    try{const snapshot=await buildPublicSnapshot(this),result=await publishFeed(this.root,snapshot);this.store.event('public-feed',result);return result;}
    catch{const result={status:'blocked',note:'GitHub yerel yazma yetkisi veya bağlantısı bekleniyor. Son kamusal veri korunuyor; gizli anahtar gönderilmedi.'};this.store.event('public-feed',result);return result;}
    finally{this.publishingBusy=false;}
  }
  async syncOpenData() {
    const last = this.store.events('open-sync', 1)[0];
    if (last && Date.now() - Date.parse(last.createdAt) < 21600000) {
      for (const event of this.store.events('fixture', 100000).reverse()) if (event.fixture.provider === 'openfootball') this.fixtures.set(event.fixture.id, event.fixture);
      return { ...last, status: 'cached' };
    }
    const year = Number(istanbulDate().slice(0,4)), start = Number(istanbulDate().slice(5,7)) >= 7 ? year : year - 1;
    let count = 0; const errors = [];
    for (const code of OPEN_LEAGUES) for (const y of [start - 1, start]) {
      try {
        const rows = await loadOpenSeason(code, `${y}-${String(y + 1).slice(-2)}`, this.providers.fetcher);
        for (const fixture of rows) { this.fixtures.set(fixture.id, fixture); this.store.event('fixture', { fixture }); count++; }
      } catch (e) { errors.push(e.message); }
    }
    const report = { status: errors.length ? 'partial' : 'complete', count, errors, license: 'CC0-1.0' };
    if (count) this.store.event('open-sync', report);
    return report;
  }
  async publishValidated({blockedProviders=[]}={}) {
    if(!this.store.settings().prematchEnabled)return {status:'disabled',sent:0};
    let examined=0,blocked=0;const reasons={};
    const approvedScopes=new Set(this.modelReports().filter(r=>r.eligible).map(r=>`${r.scope.provider}:${r.scope.leagueId}`));
    for(const fixture of [...this.fixtures.values()].filter(f=>!blockedProviders.includes(f.provider)&&approvedScopes.has(`${f.provider}:${f.leagueId}`)&&f.status==='NS'&&f.date===istanbulDate()&&Date.parse(f.kickoff)>Date.now()).slice(0,100)){
      try{
        const {analysis}=await this.analysis(fixture.id);examined++;
        const sourceAge=Date.now()-Date.parse(fixture.fetchedAt);
        if(!Number.isFinite(sourceAge)||sourceAge<0||sourceAge>900000){blocked++;const reason='Fikstür kaynağı 15 dakikadan eski veya zaman damgası geçersiz; güncel durum doğrulanamadı.';reasons[reason]=(reasons[reason]??0)+1;continue;}
        if(!analysis.publishEligible){blocked++;for(const reason of analysis.missing)reasons[reason]=(reasons[reason]??0)+1;continue;}
        let prediction=this.store.predictions().find(p=>p.fixture.id===fixture.id&&p.model===analysis.model);
        const id=prediction?.id??this.store.recordPrediction(fixture,analysis);
        if(this.store.settings().notificationsEnabled)this.store.addNotification({title:'Doğrulanmış maç öncesi analiz',body:`${fixture.home} – ${fixture.away}`,kind:'prematch',fixtureId:fixture.id},id);
        this.delivery.queue(id);
      }catch(e){this.store.event('error',{module:'validated-prematch',message:e.message});}
    }
    const result=await this.delivery.flush(this.fixtures,async(fixture,validationId)=>{const age=Date.now()-Date.parse(fixture.fetchedAt);if(!Number.isFinite(age)||age<0||age>900000)return false;const {analysis}=await this.analysis(fixture.id);return analysis.publishEligible&&analysis.validationId===validationId;},{blockedProviders});
    return {...result,examined,blocked,reasons};
  }
  async scheduledReports(now = Date.now()) {
    if (!this.store.settings().prematchEnabled) return { status: 'disabled' };
    const completed = new Set(this.store.events('analysis-report', 10000).map(r => r.key)); let reports = 0;
    for (const slot of scheduleSlots(now, this.store.settings().timeWindows,{includeUpcoming:true})) {
      const validationVersion=createHash('sha256').update(JSON.stringify(this.modelReports().map(r=>r.id))).digest('hex').slice(0,10);
      slot.key = `freshness-v3:${this.footballData.configured?'football-data':'openfootball'}:${validationVersion}:${this.store.fixtureFeatureRevision()}:${slot.key}`;
      if (completed.has(slot.key)) continue;
      const end = new Date(Date.parse(slot.date) + slot.days * 86400000).toISOString().slice(0,10);
      const candidates = this.footballData.configured?preferredFixtures([...this.fixtures.values()],this.modelReports(),slot.date,end).filter(f=>f.status==='NS'):[...this.fixtures.values()].filter(f=>f.provider==='openfootball'&&f.status==='NS'&&f.date>=slot.date&&f.date<end);
      // Empty data is retried later rather than recording a successful empty analysis.
      if (!candidates.length) continue;
      const matches = [];
      for (const fixture of candidates.slice(0, 300)) {
        if (slot.window) {
          if (!fixture.kickoff) continue;
          const [from,to]=slot.window.split('–'), endDate=from<to?slot.date:new Date(Date.parse(slot.date)+86400000).toISOString().slice(0,10);
          if(Date.parse(fixture.kickoff)<Date.parse(`${slot.date}T${from}:00+03:00`) || Date.parse(fixture.kickoff)>=Date.parse(`${endDate}T${to}:00+03:00`))continue;
        }
        try { const result = await this.analysis(fixture.id); matches.push({ fixtureId: fixture.id, home: fixture.home, away: fixture.away, status: result.analysis.status, publishEligible:result.analysis.publishEligible, missing: result.analysis.missing, prediction: result.analysis.prediction }); }
        catch (e) { matches.push({ fixtureId: fixture.id, status: 'error', missing: [e.message] }); }
      }
      if (!matches.length) continue;
      const report = { ...slot, matches, generatedAt: new Date(now).toISOString(), probabilityNote: 'Yerel araştırma hesabı; doğrulanmamış olasılıklar yayınlanmaz.' };
      if (this.store.event('analysis-report', report, `analysis-report:${slot.key}`)) {
        reports++;
        if (this.store.settings().notificationsEnabled) this.store.addNotification({ title: slot.label, body: `${matches.length} maç değerlendirildi. Eksik veriler raporda ayrı gösterilir.`, kind: 'system', fixtureId: null }, slot.key);
      }
    }
    return { status: 'complete', reports, note: 'Yerel analiz; canlı veri yoksa Radar tahmini üretilmez.' };
  }
}
