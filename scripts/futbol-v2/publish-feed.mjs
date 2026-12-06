import {FootballService} from '../../server/futbol-v2/service.mjs';
import {buildPublicSnapshot} from '../../server/futbol-v2/public-snapshot.mjs';
import {publishFeed} from '../../server/futbol-v2/feed-publisher.mjs';
const service=new FootballService(process.cwd());
try{const snapshot=await buildPublicSnapshot(service);console.log(JSON.stringify(await publishFeed(process.cwd(),snapshot)));}finally{service.store.close();}
