import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {openDatabase} from '../server/database.mjs';
import {bootstrapAdmin} from '../server/service.mjs';
import {createApi} from '../server/http.mjs';
test('Se conserva el origen HTTPS, la cookie Secure y la protección del proxy',async t=>{
 const db=await openDatabase();
 await bootstrapAdmin(db,{email:'proxy@example.test',name:'Prueba',password:'Test-only-password-983753'});
 const api=await createApi({db,port:0,publicOrigin:'https://projects.example.test'});
 t.after(async()=>{await api.close();await db.close()});
 const call=(method,path,headers={},body)=>new Promise((resolve,reject)=>{
  const payload=body===undefined?undefined:JSON.stringify(body);
  const req=request({hostname:'127.0.0.1',port:api.server.address().port,path,method,headers:{...headers,...(payload?{'content-length':Buffer.byteLength(payload)}:{})}},res=>{
   const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(Buffer.concat(chunks).toString())}));
  });req.on('error',reject);req.end(payload);
 });
 assert.equal((await call('GET','/health')).status,400);
 const headers={host:'projects.example.test',origin:'https://projects.example.test','content-type':'application/json'};
 assert.equal((await call('POST','/api/login',{...headers,origin:'https://other.example.test'},{})).status,403);
 const login=await call('POST','/api/login',headers,{email:'proxy@example.test',password:'Test-only-password-983753'});
 assert.equal(login.status,200);const cookie=login.headers['set-cookie'][0];
 assert.match(cookie,/; Secure;/);assert.match(cookie,/HttpOnly/);
 const auth={host:headers.host,cookie:cookie.split(';')[0]};
 assert.equal((await call('GET','/api/projects',auth)).status,200);
 const logout=await call('POST','/api/logout',{...headers,...auth,'x-csrf-token':login.body.csrf_token},{});
 assert.equal(logout.status,200);assert.match(logout.headers['set-cookie'][0],/; Secure;/);
});
