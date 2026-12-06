import { outcomeProbabilities, nameKey } from '../../scripts/futbol-v2/archive-quality.mjs';
export const MODEL_CANDIDATES=['poisson','decay-poisson','dixon-coles','elo-draw','venue-poisson'];
export const ALTERNATIVE_VERSION='goals-elo-venue-v2';
export function alternativeForecast(fixture,history,variant,raw,{prepared=false}={}){
  if(variant==='poisson')return raw?[raw.home,raw.draw,raw.away]:null;
  if(!MODEL_CANDIDATES.includes(variant))throw new Error('Bilinmeyen model.');
  fixture={...fixture,homeId:fixture.homeId??nameKey(fixture.home),awayId:fixture.awayId??nameKey(fixture.away)};
  const rows=prepared?history:prepareRows(fixture,history);
  if(rows.length<100)return null;
  const homeRows=rows.filter(r=>r.homeId===fixture.homeId||r.awayId===fixture.homeId),awayRows=rows.filter(r=>r.homeId===fixture.awayId||r.awayId===fixture.awayId);
  if(homeRows.length<5||awayRows.length<5||[homeRows.at(-1),awayRows.at(-1)].some(r=>Date.parse(fixture.date)-Date.parse(r.date)>30*86400000))return null;
  if(variant==='elo-draw'){
    const ratings=new Map();let draws=0;
    for(const r of rows){const h=ratings.get(r.homeId)??1500,a=ratings.get(r.awayId)??1500,e=1/(1+10**((a-h-65)/400)),y=r.homeGoals>r.awayGoals?1:r.homeGoals===r.awayGoals?.5:0;ratings.set(r.homeId,h+20*(y-e));ratings.set(r.awayId,a-20*(y-e));draws+=Number(y===.5);}
    const delta=(ratings.get(fixture.homeId)??1500)+65-(ratings.get(fixture.awayId)??1500),e=1/(1+10**(-delta/400));
    const draw=Math.max(.08,Math.min(.4,(draws+3)/(rows.length+10)*Math.exp(-Math.abs(delta)/600)));
    return [(1-draw)*e,draw,(1-draw)*(1-e)];
  }
  const weighted=(rs,fn,prior=0,strength=0)=>{
    let sum=prior*strength,weight=strength;for(const r of rs){const w=r.weight;sum+=w*fn(r);weight+=w;}return sum/weight;
  };
  const baseHome=weighted(rows,r=>r.homeGoals),baseAway=weighted(rows,r=>r.awayGoals),overall=(baseHome+baseAway)/2;
  if(!(overall>0))return null;
  if(variant==='venue-poisson'){
    // Venue-specific attack/defence with partial pooling; fixed candidate before holdout.
    const homeVenue=homeRows.filter(r=>r.homeId===fixture.homeId),awayVenue=awayRows.filter(r=>r.awayId===fixture.awayId);
    const pooled=(rs,fn,base)=>weighted(rs,fn,base,8);
    const h=Math.max(.05,Math.min(8,pooled(homeVenue,r=>r.homeGoals,baseHome)*pooled(awayVenue,r=>r.homeGoals,baseHome)/baseHome));
    const a=Math.max(.05,Math.min(8,pooled(awayVenue,r=>r.awayGoals,baseAway)*pooled(homeVenue,r=>r.awayGoals,baseAway)/baseAway));
    return outcomeProbabilities(h,a);
  }
  const rate=(rs,id,attack)=>weighted(rs,r=>r.homeId===id?r[attack?'homeGoals':'awayGoals']:r[attack?'awayGoals':'homeGoals'],overall,10);
  const h=Math.max(.05,Math.min(8,baseHome*rate(homeRows,fixture.homeId,true)*rate(awayRows,fixture.awayId,false)/overall**2)),a=Math.max(.05,Math.min(8,baseAway*rate(awayRows,fixture.awayId,true)*rate(homeRows,fixture.homeId,false)/overall**2));
  const p=outcomeProbabilities(h,a);
  if(variant==='dixon-coles'){
    // Fixed low-score correction is compared as a candidate, never chosen on holdout labels.
    const rho=-.08,p00=Math.exp(-h-a),delta=p00*h*a*rho;
    p[0]+=delta;p[2]+=delta;p[1]-=2*delta;
  }
  const total=p.reduce((n,v)=>n+Math.max(1e-12,v),0);return p.map(v=>Math.max(1e-12,v)/total);
}
function prepareRows(fixture,history){const day=Date.parse(fixture.date)/86400000;return history.filter(r=>r.date<fixture.date&&r.leagueId===fixture.leagueId&&r.provider===fixture.provider).map(r=>({date:r.date,homeId:r.homeId??nameKey(r.home),awayId:r.awayId??nameKey(r.away),homeGoals:r.homeGoals,awayGoals:r.awayGoals,weight:2**(-(day-(r._dayNumber??Date.parse(r.date)/86400000))/120)})).sort((a,b)=>a.date.localeCompare(b.date));}
export function candidateForecasts(fixture,history,raw){const rows=prepareRows(fixture,history);return Object.fromEntries(MODEL_CANDIDATES.map(name=>[name,alternativeForecast(fixture,rows,name,raw,{prepared:true})]));}
