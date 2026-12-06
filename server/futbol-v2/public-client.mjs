export const RELEASE_JS=`
const search=document.querySelector('#search'),date=document.querySelector('#date');
function update(){let count=0;for(const card of document.querySelectorAll('.match')){card.hidden=!(card.dataset.search.includes(search.value.toLocaleLowerCase('tr-TR'))&&(!date.value||card.dataset.date===date.value));if(!card.hidden)count++;}document.querySelector('#count').textContent=count+' maç gösteriliyor';for(const p of document.querySelectorAll('[data-expires]'))if(Date.parse(p.dataset.expires)<=Date.now())p.textContent='Tahminin güncellik süresi doldu; yeniden doğrulama gerekli.';}
search.addEventListener('input',update);date.addEventListener('change',update);update();setInterval(update,30000);
let refreshing=false;
async function refresh(){if(refreshing||document.hidden||document.documentElement.dataset.live!=='true')return;refreshing=true;try{
 const r=await fetch('/api/futbol-v2?view=page');if(!r.ok)throw Error();const incoming=new DOMParser().parseFromString(await r.text(),'text/html');
 const open=new Set([...document.querySelectorAll('.match details[open]')].map(d=>d.closest('.match').dataset.id));
 const next=incoming.querySelector('.grid');if(!next)throw Error();document.querySelector('.grid').replaceChildren(...next.children);
 for(const d of document.querySelectorAll('.match details'))d.open=open.has(d.closest('.match').dataset.id);
 for(const selector of ['#updated-at','#matches-title','#models table','#radar']){const target=document.querySelector(selector),source=incoming.querySelector(selector);if(target&&source)target.replaceChildren(...source.childNodes);}
 const chosen=date.value;date.replaceChildren(...incoming.querySelector('#date').children);date.value=chosen;update();
 }catch{const at=document.querySelector('#updated-at');if(!at.textContent.includes('Bağlantı yenilenemedi'))at.textContent+=' Bağlantı yenilenemedi; son veri gösteriliyor.';}finally{refreshing=false;}}
setInterval(refresh,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
`;
