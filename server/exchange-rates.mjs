import {randomUUID} from 'node:crypto';
import {day,fail} from './security.mjs';
const provider='Cambios Chaco';
const currentURL='https://www.cambioschaco.com.py/api/branch_office/1/exchange';
const historyURL='https://www.cambioschaco.com.py/en//perfil-de-moneda/?currency=usd';
export function paraguayDate(date=new Date()){
 return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Asuncion',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
function validRate(value){return Number.isFinite(value)&&value>0&&value<=1e6}
export function parseChacoHistory(html){
 const rates=new Map();
 for(const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cells=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell=>cell[1].replace(/<[^>]+>/g,'').trim());
  if(cells.length!==3)continue;
  const date=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cells[0]);
  if(!date)continue;
  const sale=cells[2].trim();
  if(!/^\d{1,3}(?:\.\d{3})*(?:,\d+)?$|^\d+(?:,\d+)?$/.test(sale))continue;
  const rate=Number(sale.replace(/\./g,'').replace(',','.'));
  const iso=date[3]+'-'+date[2]+'-'+date[1];
  if(validRate(rate)&&!rates.has(iso))rates.set(iso,rate);
 }
 return rates;
}
export function createExchangeRateProvider({fetchImpl=fetch,now=()=>new Date()}={}){
 const pending=new Map();
 async function request(url){
  try{
   const response=await fetchImpl(url,{signal:AbortSignal.timeout(12000),headers:{Accept:'application/json,text/html'}});
   if(!response.ok)throw Error('HTTP');
   const reader=response.body.getReader();let size=0;const chunks=[];
   while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>2*1024*1024){await reader.cancel();throw Error('Size')}chunks.push(Buffer.from(part.value))}
   return Buffer.concat(chunks).toString('utf8');
  }catch{fail(502,'No se pudo consultar Cambios Chaco. Intentá nuevamente en unos minutos.')}
 }
 async function lookup(db,date){
  if(!day(date))fail(400,'Elegí una fecha de emisión.');
  const instant=now(),today=paraguayDate(instant);
  if(date>today)fail(400,'La cotización automática requiere una fecha de hoy o anterior.');
  const [cached]=await db.query('SELECT * FROM exchange_quotes WHERE provider=? AND quotation_date=? ORDER BY fetched_at DESC,id DESC LIMIT 1',[provider,date]);
  if(cached)return cached;
  let rate,source;
  if(date===today){
   const raw=await request(currentURL);let data;
   try{data=JSON.parse(raw)}catch{fail(502,'Cambios Chaco devolvió una cotización inválida.')}
   const item=Array.isArray(data.items)?data.items.find(item=>item.isoCode==='USD'):null;
   const published=String(item?.updatedAt||data.updateTs||'').slice(0,10);
   if(published===date&&validRate(Number(item?.salePrice))){rate=Number(item.salePrice);source=currentURL}
  }
  if(!rate){
   const html=await request(historyURL);rate=parseChacoHistory(html).get(date);source=historyURL;
  }
  if(!rate)fail(404,'Cambios Chaco no publica una cotización consultable para esa fecha. Se requiere consultar el histórico con el proveedor.');
  const quote={id:randomUUID(),provider,branch:'Casa Central · Asunción',currency:'USD',side:'venta',quotation_date:date,rate,source_url:source,fetched_at:instant.getTime()};
  await db.query('INSERT INTO exchange_quotes (id,provider,branch,currency,side,quotation_date,rate,source_url,fetched_at) VALUES (?,?,?,?,?,?,?,?,?)',Object.values(quote));
  return quote;
 }
 return async(db,date)=>{
  if(pending.has(date))return pending.get(date);
  const result=lookup(db,date);pending.set(date,result);
  try{return await result}finally{pending.delete(date)}
 };
}

export function startDailyExchangeRefresh({db,lookup,now=()=>new Date(),onError=error=>console.error('Actualización diaria de cotización pendiente',error.message)}){
 let running=null,lastSuccess='',nextAttempt=0,stopped=false;
 function check(startup=false){
  if(stopped)return Promise.resolve();
  if(running)return running;
  const instant=now(),date=paraguayDate(instant);
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Asuncion',hour:'2-digit',hourCycle:'h23'}).format(instant));
  if(lastSuccess===date||(!startup&&(hour<9||instant.getTime()<nextAttempt)))return Promise.resolve();
  running=Promise.resolve().then(()=>lookup(db,date)).then(()=>{
   lastSuccess=date;nextAttempt=0;
  }).catch(error=>{
   nextAttempt=now().getTime()+30*60*1000;
   onError(error);
  }).finally(()=>{running=null});
  return running;
 }
 const timer=setInterval(()=>{void check()},60000);
 timer.unref();
 const ready=check(true);
 return {ready,check,stop:async()=>{stopped=true;clearInterval(timer);await running}};
}
