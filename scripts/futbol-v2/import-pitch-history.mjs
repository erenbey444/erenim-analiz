import {loadEnv} from 'vite';import{LocalStore}from'../../server/futbol-v2/store.mjs';import{PitchAPI,normalizePitchMatch}from'../../server/futbol-v2/pitchapi.mjs';
const store=new LocalStore('.local/futbol-v2/platform.sqlite'),pitch=new PitchAPI(store,{env:loadEnv('production',process.cwd(),'FOOTBALL_V2_')});
const targets=[['ENG','Premier League'],['ESP','LaLiga'],['ITA','Serie A'],['GER','Bundesliga'],['FRA','Ligue 1'],['NED','Eredivisie'],['POR','Liga Portugal']];
try{const result=await pitch.request('leagues'),leagues=Array.isArray(result)?result:result.leagues;let total=0;
for(const [country,name]of targets){const league=leagues.find(l=>l.country_code===country&&l.name===name);if(!league){console.log(JSON.stringify({league:name,status:'not-found'}));continue;}
for(const season of ['2025/2026','2026/2027']){try{const data=await pitch.request(`leagues/${league.id}/matches`,{season,status:'all'},3600000);let count=0;
for(const row of data.matches??[]){const fixture=normalizePitchMatch({...row,league:{...league,...data.league},season});if(!fixture)continue;store.event('fixture',{fixture});store.settle(fixture);count++;}total+=count;store.event('pitch-history',{leagueId:league.id,season,count});console.log(JSON.stringify({league:name,season,count,exampleKeys:Object.keys(data.matches?.[0]??{})}));}catch(e){console.log(JSON.stringify({league:name,season,status:'unavailable',reason:e.message}));}}
}console.log(JSON.stringify({total}));}finally{store.close();}
