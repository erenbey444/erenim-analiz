import { FootballService } from '../../server/futbol-v2/service.mjs';
import { buildArchiveBridge } from '../../server/futbol-v2/archive-bridge.mjs';
import { istanbulDate } from '../../server/futbol-v2/providers.mjs';
const service=new FootballService(process.cwd());
try{const {archive}=await service.history();const bridge=buildArchiveBridge(archive,[...service.fixtures.values()],{asOf:istanbulDate()});console.log(JSON.stringify({id:bridge.id,cutoff:bridge.cutoff,rows:bridge.rows.length,leagues:bridge.leagues.map(({aliases,conflictRows,...r})=>({...r,unresolvedNames:aliases.length}))},null,2));}finally{service.store.close();}
