export type Section = 'dashboard' | 'today' | 'week' | 'prematch' | 'live' | 'radar' | 'leagues' | 'history' | 'performance' | 'notifications' | 'admin';
export interface Fixture { id: string; provider: string; date: string; kickoff: string | null; displayTime?: string; home: string; away: string; league: string; country?: string; status: string; minute: number | null; homeGoals: number | null; awayGoals: number | null; fetchedAt?: string }
export interface Notification { id: number; createdAt: string; title: string; body: string; kind: string; fixtureId: string | null; read: boolean }
export interface Settings { leagues: number[]; pollSeconds: number; dailyBudget: number; radarEnabled: boolean; prematchEnabled: boolean; notificationsEnabled: boolean; timeWindows: string[] }
export interface Metric { count: number; accuracy: number; logLoss: number; brier: number }
export interface Job { id: number; createdAt: string; kind: string; status: string; message?: string; note?: string }
export interface Bootstrap { token: string; now: string; date: string; environment: string; productionWrites: boolean;
  liveRelease?:{verified:boolean;url:string;checkedAt:string}|null;
  publicFeed?:{status:string;at?:string;note?:string;createdAt:string}|null;
  initialFixtures?: Fixture[];
  release?: {preparedAt:string;matches:number;mode:string;productionDeployed:boolean}|null;
  scoreFeed?: {receivedAt:string;warning:string;attribution:string;matches:{id:string;home:string;away:string;kickoff:string;status:string;homeGoals:number|null;awayGoals:number|null;latencySeconds:number|null}[]} | null;
  systems: {id:string;title:string;state:string;detail:string}[];
  bridge: null | {historyRows:number;cutoff:string;leagues:{code:string;league:string;mappedTeams:number;currentTeams:number;linkedRows:number;unresolvedRows:number;overlap:number;conflicts:number}[]};
  validation: { id: string; checks?:{criterion:string;value:number|null;required:string;passed:boolean}[]; selectedModel?:string; comparisons?:{name:string;selectionLogLoss:number|null;calibrated:{logLoss:number|null;brier:number|null;ece:number|null}}[]; bridgeCutoff?:string; scope: {provider:string;league:string}; rows:number; samples:number; calibrationCount:number;testCount:number; eligible:boolean; reasons:string[];raw:{logLoss:number|null};baseline:{logLoss:number|null};calibrated:{logLoss:number|null;brier:number|null;ece:number|null};calibrationEnd:string|null;testStart:string|null;testEnd:string|null }[];
  deliveries: {id:number;createdAt:string;channel:string;status:string;reason?:string}[];
  reports: { id: number; label: string; generatedAt: string; matches: { fixtureId: string; home?: string; away?: string; status: string; missing: string[]; prediction?: Analysis['prediction'] }[] }[];
  providers: { apiFootball: boolean; apiFootballPaused: boolean; footballData: boolean; usedToday: number; dailyBudget: number; apiMode: string };
  archive: { rows: number; latest: string; benchmark: Record<string, { count: number; logLoss: number; brier: number }> } | null;
  settings: Settings; notifications: Notification[]; metrics: { predictions: number; settled: number; groups: Record<string, Metric> };
  telegram: { mode: string; tokenConfigured: boolean; prematchConfigured: boolean; radarConfigured: boolean; distinctChannels: boolean; warning: string | null };
  outbox: { id: number; createdAt: string; channel: string; text: string; status: string }[];
  jobs: Job[]; logs: { id: number; createdAt: string; module: string; message: string }[];
  radar: { eligible: boolean; reasons: string[]; probability: number | null; requirements?:{id:string;label:string;available:boolean}[] };
  readiness: { prematch: string; radar: string; worker: string };
}
export interface Form { count: number; points: number; scored: number | null; conceded: number | null; outcomes: string[] }
export interface Analysis {
  comparison: string[];
  fixtureId: string; model: string; calculatedAt: string; publishEligible: boolean; status: string; missing: string[];
  commentary?: {engine:string;sections:{title:string;text:string;kind:string}[];scenarios:{title:string;text:string;kind:string}[];limitations:string[]};
  prediction: null | { homeRate: number; awayRate: number; home: number; draw: number; away: number; over25: number; under25: number; bothTeamsScore: number; scores: { score: string; probability: number }[]; disclaimer: string };
  evidence: { leagueMatches: number; homeMatches: number; awayMatches: number; lastHome?: string; lastAway?: string; homeForm: Record<number, Form>; awayForm: Record<number, Form>; homeVenue: Form; awayVenue: Form; h2h: { date: string; home: string; away: string; score: string }[] };
  tactical: { evidence: string[]; missing: string[]; verdict: string };
}
export interface AnalysisResponse { fixture: Fixture; analysis: Analysis }
export interface FixturesResponse { fixtures: Fixture[]; provider: string; fetchedAt: string | null; warning: string | null; errors: string[] }
export interface BackfillPlan { from: string; to: string; days: number; estimatedCalls: number; remainingBudget: number; executable: boolean; note: string }
