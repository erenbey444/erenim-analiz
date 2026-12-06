import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
export const DEFAULT_SETTINGS = { leagues: [], pollSeconds: 60, dailyBudget: 80, radarEnabled: false, prematchEnabled: true,
  notificationsEnabled: true, timeWindows: ['09:00–13:00', '13:00–15:00', '15:00–17:00', '17:00–19:00', '19:00–21:00', '21:00–00:00'] };
export class LocalStore {
  constructor(filename) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, dedupe TEXT UNIQUE, created_at TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS predictions(id TEXT PRIMARY KEY, fixture_id TEXT NOT NULL, kickoff TEXT NOT NULL, created_at TEXT NOT NULL, model TEXT NOT NULL, payload TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(fixture_id,model));
      CREATE TRIGGER IF NOT EXISTS immutable_prediction_update BEFORE UPDATE ON predictions BEGIN SELECT RAISE(ABORT,'immutable prediction'); END;
      CREATE TRIGGER IF NOT EXISTS immutable_prediction_delete BEFORE DELETE ON predictions BEGIN SELECT RAISE(ABORT,'immutable prediction'); END;`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS fixture_cache(id TEXT PRIMARY KEY,payload TEXT NOT NULL,updated_at TEXT NOT NULL,content_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS local_meta(name TEXT PRIMARY KEY,value INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS events_kind_id ON events(kind,id);
      INSERT OR IGNORE INTO local_meta VALUES('fixture_revision',0);
      INSERT OR IGNORE INTO local_meta VALUES('fixture_content_revision',0);`);
    if(!this.db.prepare("SELECT value FROM local_meta WHERE name='fixture_cache_migrated'").get()){
      this.db.exec('BEGIN IMMEDIATE');
      try{
        if(this.db.prepare("SELECT value FROM local_meta WHERE name='fixture_cache_migrated'").get()){this.db.exec('COMMIT');return;}
        const statement=this.db.prepare('INSERT INTO fixture_cache VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at,content_hash=excluded.content_hash');
        for(const row of this.db.prepare("SELECT payload,created_at FROM events WHERE kind='fixture' ORDER BY id").iterate()){
          const fixture=JSON.parse(row.payload).fixture;if(!fixture?.id)continue;
          statement.run(fixture.id,JSON.stringify(fixture),row.created_at,this.fixtureHash(fixture));
        }
        this.db.exec("INSERT INTO local_meta VALUES('fixture_cache_migrated',1);UPDATE local_meta SET value=value+1 WHERE name='fixture_revision';COMMIT");
      }catch(e){this.db.exec('ROLLBACK');throw e;}
    }
  }
  fixtureHash(fixture){const {fetchedAt,...content}=fixture;return createHash('sha256').update(JSON.stringify(content)).digest('hex');}
  fixtureRevision(){return this.db.prepare("SELECT value FROM local_meta WHERE name='fixture_revision'").get().value;}
  fixtureFeatureRevision(){return this.db.prepare("SELECT value FROM local_meta WHERE name='fixture_content_revision'").get().value;}
  eventRevision(kind){return this.db.prepare('SELECT id FROM events WHERE kind=? ORDER BY id DESC LIMIT 1').get(kind)?.id??0;}
  fixtures(){return this.db.prepare('SELECT payload FROM fixture_cache ORDER BY id').all().map(r=>JSON.parse(r.payload));}
  event(kind, payload, dedupe = null, createdAt = new Date().toISOString()) {
    if(this.closed)return false;
    if(kind==='fixture'&&payload.fixture?.id){
      const fixture=payload.fixture,hash=this.fixtureHash(fixture),prior=this.db.prepare('SELECT content_hash FROM fixture_cache WHERE id=?').get(fixture.id);
      this.db.prepare('INSERT INTO fixture_cache VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at,content_hash=excluded.content_hash').run(fixture.id,JSON.stringify(fixture),createdAt,hash);
      this.db.prepare("UPDATE local_meta SET value=value+1 WHERE name='fixture_revision'").run();
      if(prior?.content_hash===hash)return false;
      this.db.prepare("UPDATE local_meta SET value=value+1 WHERE name='fixture_content_revision'").run();
    }
    const result = this.db.prepare('INSERT OR IGNORE INTO events(kind,dedupe,created_at,payload) VALUES(?,?,?,?)').run(kind, dedupe, createdAt, JSON.stringify(payload));
    return Number(result.changes) > 0;
  }
  events(kind, limit = 1000) { return this.db.prepare('SELECT * FROM events WHERE kind=? ORDER BY id DESC LIMIT ?').all(kind, limit).map(r => ({ id: r.id, createdAt: r.created_at, ...JSON.parse(r.payload) })); }
  settings() { return { ...DEFAULT_SETTINGS, ...(this.events('settings', 1)[0]?.settings ?? {}) }; }
  notifications() {
    const read = new Set(this.events('notification-read', 10000).map(r => r.notificationId));
    return this.events('notification', 1000).map(r => ({ ...r, read: read.has(r.id) }));
  }
  addNotification(note, key) { return this.event('notification', note, `notification:${key}`); }
  recordPrediction(fixture, analysis, now = Date.now()) {
    if (!analysis.publishEligible || !analysis.prediction || fixture.status !== 'NS' || !fixture.kickoff || Date.parse(fixture.kickoff) <= now)
      throw new Error('Yayımlanabilir maç öncesi model ve gelecekteki başlama saati gerekiyor.');
    const probabilities = [analysis.prediction.home, analysis.prediction.draw, analysis.prediction.away];
    if (probabilities.some(p => !Number.isFinite(p) || p < 0 || p > 1) || Math.abs(probabilities.reduce((a, b) => a + b, 0) - 1) > 1e-6) throw new Error('Geçersiz olasılık dağılımı');
    const id = randomUUID(), createdAt = new Date(now).toISOString();
    const payload = JSON.stringify({ fixture, analysis });
    const digest = createHash('sha256').update(payload).digest('hex');
    this.db.prepare('INSERT INTO predictions VALUES(?,?,?,?,?,?,?)').run(id, fixture.id, fixture.kickoff, createdAt, analysis.model, payload, digest);
    return id;
  }
  predictions() { return this.db.prepare('SELECT * FROM predictions ORDER BY created_at DESC LIMIT 10000').all().map(r => ({ id: r.id, createdAt: r.created_at, model: r.model, digest: r.digest, ...JSON.parse(r.payload) })); }
  settle(fixture, now = Date.now()) {
    if (!['api-football','football-data','pitchapi'].includes(fixture.provider) || fixture.status !== 'FT' || !Number.isInteger(fixture.homeGoals) || !Number.isInteger(fixture.awayGoals) || fixture.homeGoals < 0 || fixture.awayGoals < 0) return false;
    const prediction = this.predictions().find(p => p.fixture.id === fixture.id);
    if (!prediction || Date.parse(prediction.fixture.kickoff) > now || Date.parse(prediction.createdAt) >= Date.parse(prediction.fixture.kickoff)) return false;
    const outcome = fixture.homeGoals > fixture.awayGoals ? '1' : fixture.homeGoals < fixture.awayGoals ? '2' : 'X';
    return this.event('settlement', { predictionId: prediction.id, fixtureId: fixture.id, provider: fixture.provider, outcome, homeGoals: fixture.homeGoals, awayGoals: fixture.awayGoals }, `settlement:${prediction.id}`);
  }
  metrics() {
    const settled = new Map(this.events('settlement', 10000).map(r => [r.predictionId, r]));
    const groups = {};
    for (const p of this.predictions()) {
      const s = settled.get(p.id); if (!s) continue;
      const ps = [p.analysis.prediction.home, p.analysis.prediction.draw, p.analysis.prediction.away];
      const y = ['1', 'X', '2'].indexOf(s.outcome), loss = -Math.log(Math.max(1e-15, ps[y]));
      const brier = ps.reduce((sum, v, i) => sum + (v - Number(i === y)) ** 2, 0);
      const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.parse(p.createdAt));
      const day = new Date(`${localDate}T00:00:00Z`); day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
      for (const key of ['all', `model:${p.model}`, `league:${p.fixture.league}`, `day:${localDate}`, `week:${day.toISOString().slice(0,10)}`, `month:${localDate.slice(0,7)}`, `year:${localDate.slice(0,4)}`]) {
        const m = groups[key] ?? { count: 0, correct: 0, logLoss: 0, brier: 0 };
        m.count++; m.correct += Number(ps.indexOf(Math.max(...ps)) === y); m.logLoss += loss; m.brier += brier; groups[key] = m;
      }
    }
    return { predictions: this.predictions().length, settled: settled.size, groups: Object.fromEntries(Object.entries(groups).map(([k, m]) => [k, { count: m.count, accuracy: m.correct / m.count, logLoss: m.logLoss / m.count, brier: m.brier / m.count }])) };
  }
  close() { if(!this.closed){this.closed=true;this.db.close();} }
}
