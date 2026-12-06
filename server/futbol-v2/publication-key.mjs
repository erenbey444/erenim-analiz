const key=value=>String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/ı/g,'i').replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter((word,i,all)=>!(['fc','cf','afc','sc','cfc'].includes(word)&&(i===0||i===all.length-1))).join(' ');
// Display/delivery deduplication only. Never used to merge training IDs or scores.
export const publicationMatchKey=f=>JSON.stringify([f.kickoff,key(f.home),key(f.away)]);
