import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase} from '../server/database.mjs';
import {bootstrapAdmin,service} from '../server/service.mjs';
import {createApi} from '../server/http.mjs';
import {createExchangeRateProvider,parseChacoHistory,paraguayDate} from '../server/exchange-rates.mjs';

test('Cotizaciones por fecha, cache, trazabilidad y presupuesto USD',async t=>{
 const db=await openDatabase();t.after(()=>db.close());
 const admin=await bootstrapAdmin(db,{email:'rates@example.test',name:'Administrador',password:randomBytes(24).toString('base64url')});
 const now=()=>new Date('2026-12-02T14:00:00Z');
 const html='<table><tbody><tr><td>01/12/2026</td><td>6.900</td><td>7.000 <i></i></td></tr></tbody></table>';
 let requests=0;
 const lookup=createExchangeRateProvider({now,fetchImpl:async url=>{
  requests++;
  return new Response(url.includes('/api/')?JSON.stringify({items:[{isoCode:'USD',salePrice:7100,updatedAt:'2026-12-02T10:00:00-0300'}]}):html);
 }});
 assert.equal(paraguayDate(new Date('2026-12-03T01:00:00Z')),'2026-12-02');
 assert.equal(parseChacoHistory(html).get('2026-12-01'),7000);
 const [first,second]=await Promise.all([lookup(db,'2026-12-01'),lookup(db,'2026-12-01')]);
 assert.equal(first.rate,7000);assert.equal(first.id,second.id);assert.equal(requests,1);
 const cached=await lookup(db,'2026-12-01');assert.equal(cached.id,first.id);assert.equal(requests,1);
 const today=await lookup(db,'2026-12-02');assert.equal(today.rate,7100);
 await assert.rejects(lookup(db,'2026-12-04'),{status:400});
 await assert.rejects(lookup(db,'2026-02-31'),{status:400});
 await assert.rejects(lookup(db,'2026-11-30'),{status:404});
 const failLookup=createExchangeRateProvider({now,fetchImpl:async()=>{throw Error('sin conexión')}});
 await assert.rejects(failLookup(db,'2026-11-29'),{status:502});
 const call=(actor,method,route,body={})=>db.transaction(tx=>service(tx,actor,method,route,body));
 const project=await call(admin,'POST','/api/projects',{name:'Cotizaciones'});
 const url='/api/projects/'+project.id+'/costs';
 const expense={id:'test',concept:'Prueba',currency:'USD',amount:100,exchange_rate:first.rate,exchange_quote_id:first.id,date:'2026-12-01',category:'Base',status:'Pendiente',payments:[]};
 const details={currency:'USD',amount:100,date:'2026-12-01',exchange_rate:first.rate,exchange_quote_id:first.id};
 const costs={currency:'PYG',quotes:[],expenses:[expense],suppliers:[],approvedBudget:700000,approvedBudgetDetails:details};
 let record=await call(admin,'PUT',url,{version:0,payload:costs});
 expense.payments.push({id:'payment',amount:50,date:'2026-12-02',exchange_rate:today.rate,exchange_quote_id:today.id,notes:'Anticipo'});
 record=await call({...admin,role:'responsable'},'PUT',url,{version:record.version,payload:costs});
 assert.equal(record.payload.expenses[0].payments[0].exchange_quote_id,today.id);
 const invalid=structuredClone(costs);invalid.expenses[0].payments[0].date='2026-12-01';
 await assert.rejects(call(admin,'PUT',url,{version:record.version,payload:invalid}),{status:400});
 const tampered=structuredClone(costs);tampered.expenses[0].exchange_rate=1;
 await assert.rejects(call(admin,'PUT',url,{version:record.version,payload:tampered}),{status:400});
 const changed=structuredClone(costs);changed.approvedBudgetDetails.date='2026-12-02';changed.approvedBudgetDetails.exchange_quote_id=today.id;changed.approvedBudgetDetails.exchange_rate=today.rate;changed.approvedBudget=710000;
 await assert.rejects(call({...admin,role:'responsable'},'PUT',url,{version:record.version,payload:changed}),{status:403});
 const badBudget=structuredClone(costs);badBudget.approvedBudget=1;
 await assert.rejects(call(admin,'PUT',url,{version:record.version,payload:badBudget}),{status:400});
 assert.equal((await call(admin,'GET',url)).payload.approvedBudget,700000);
});

test('API de cotización autenticada y consulta externa fuera de la transacción',async t=>{
 const db=await openDatabase();
 const password=randomBytes(24).toString('base64url');
 await bootstrapAdmin(db,{email:'http-rates@example.test',name:'Administrador',password});
 let calls=0;
 const api=await createApi({db,port:0,exchangeNow:()=>new Date('2026-12-02T14:00:00Z'),exchangeFetch:async()=>{
  calls++;await db.query('SELECT id FROM users LIMIT 1');
  return new Response(JSON.stringify({items:[{isoCode:'USD',salePrice:7100,updatedAt:'2026-12-02T10:00:00-0300'}]}));
 }});
 t.after(async()=>{await api.close();await db.close()});
 const url=api.url+'/api/exchange-rates/USD/2026-12-02';
 assert.equal((await fetch(url)).status,401);assert.equal(calls,0);
 const login=await fetch(api.url+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'http-rates@example.test',password})});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const response=await fetch(url,{headers:{cookie}});
 assert.equal(response.status,200);const quote=await response.json();assert.equal(quote.rate,7100);assert.equal(quote.side,'venta');
 assert.equal((await fetch(url,{headers:{cookie}})).status,200);assert.equal(calls,1);
});

test('Actualización diaria a las 09:00 de Paraguay y recuperación de fallos',async t=>{
 const {startDailyExchangeRefresh}=await import('../server/exchange-rates.mjs');
 let instant=new Date('2026-12-02T15:00:00Z'),failNext=false;
 const dates=[],errors=[];
 const refresh=startDailyExchangeRefresh({
  db:{},now:()=>instant,
  lookup:async(_db,date)=>{dates.push(date);if(failNext)throw Error('sin conexión')},
  onError:error=>errors.push(error.message)
 });
 t.after(()=>refresh.stop());
 await refresh.ready;
 assert.deepEqual(dates,['2026-12-02']);
 instant=new Date('2026-12-02T21:00:00Z');await refresh.check();
 assert.equal(dates.length,1);
 instant=new Date('2026-12-03T11:59:00Z');await refresh.check();
 assert.equal(dates.length,1);
 instant=new Date('2026-12-03T12:00:00Z');await Promise.all([refresh.check(),refresh.check()]);
 assert.deepEqual(dates,['2026-12-02','2026-12-03']);
 failNext=true;instant=new Date('2026-12-04T12:00:00Z');await refresh.check();
 assert.equal(errors.length,1);assert.equal(dates.length,3);
 instant=new Date('2026-12-04T12:29:00Z');await refresh.check();assert.equal(dates.length,3);
 failNext=false;instant=new Date('2026-12-04T12:30:00Z');await refresh.check();
 assert.equal(dates.length,4);
 instant=new Date('2026-12-04T20:00:00Z');await refresh.check();assert.equal(dates.length,4);
 await refresh.stop();
 instant=new Date('2026-12-05T12:00:00Z');await refresh.check();assert.equal(dates.length,4);
});
test('La cotización diaria guardada se reutiliza al reiniciar el proveedor',async t=>{
 const db=await openDatabase();t.after(()=>db.close());
 let instant=new Date('2026-12-02T12:00:00Z'),requests=0;
 const options={
  now:()=>instant,
  fetchImpl:async()=>{
   requests++;
   return new Response(JSON.stringify({items:[{isoCode:'USD',salePrice:7100,updatedAt:'2026-12-02T09:00:00-0300'}]}));
  }
 };
 const first=await createExchangeRateProvider(options)(db,'2026-12-02');
 instant=new Date('2026-12-02T23:00:00Z');
 const second=await createExchangeRateProvider(options)(db,'2026-12-02');
 assert.equal(second.id,first.id);assert.equal(requests,1);
});
