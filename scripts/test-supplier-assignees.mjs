import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {bootstrapAdmin,service} from '../server/service.mjs';
import {createApi} from '../server/http.mjs';
test('Responsables funcionarios y proveedores: permisos, persistencia y cambios',async t=>{
 const db=await openDatabase();
 const admin=await bootstrapAdmin(db,{email:'admin@example.test',name:'Admin',password:'Test-only-password-247836'});
 const run=(method,path,body,user=admin)=>db.transaction(tx=>service(tx,user,method,path,body));
 const manager=await run('POST','/api/users',{email:'manager@example.test',name:'Responsable',role:'responsable',password:'Test-only-password-247836'});
 const reader=await run('POST','/api/users',{email:'reader@example.test',name:'Consulta',role:'consulta',password:'Test-only-password-247836'});
 const api=await createApi({db,port:0});t.after(async()=>{await api.close();await db.close()});
 assert.equal((await fetch(api.url+'/api/suppliers')).status,401);
 const login=await fetch(api.url+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'manager@example.test',password:'Test-only-password-247836'})});
 const session=await login.json(),cookie=login.headers.get('set-cookie').split(';')[0];
 const call=(method,body,csrf=session.csrf_token)=>fetch(api.url+'/api/suppliers',{method,headers:{cookie,'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify(body)});
 assert.equal((await call('POST',{name:'Proveedor de prueba'},'')).status,403);
 let response=await call('POST',{name:'  Proveedor   de prueba  '});
 assert.equal(response.status,200);const supplier=await response.json();assert.equal(supplier.name,'Proveedor de prueba');
 response=await call('POST',{name:'proveedor de prueba'});assert.equal((await response.json()).id,supplier.id);
 const same=await Promise.all([call('POST',{name:'Proveedor adicional'}),call('POST',{name:'PROVEEDOR ADICIONAL'})]);
 assert.equal((await same[0].json()).id,(await same[1].json()).id);
 await assert.rejects(run('POST','/api/suppliers',{name:'No permitido'},reader),e=>e.status===403);
 assert.equal((await run('GET','/api/suppliers',undefined,reader)).length,2);
 assert.equal((await run('GET','/api/users')).length,3); // A supplier is not a login account.
 const p=await run('POST','/api/projects',{name:'Proyecto de prueba'});
 let parent=await run('POST','/api/projects/'+p.id+'/tasks',{name:'Instalaciones',supplier_id:supplier.id},manager);
 assert.equal(parent.owner_id,null);assert.equal(parent.supplier_id,supplier.id);
 const sub=await run('POST','/api/tasks/'+parent.id+'/subtasks',{name:'Verificar',supplier_id:supplier.id},manager);
 assert.equal(sub.supplier_id,supplier.id);
 await run('PATCH','/api/subtasks/'+sub.id,{version:sub.version,status:'doing'},manager);
 const tasks=await run('GET','/api/projects/'+p.id+'/tasks',undefined,reader);
 assert.equal(tasks[0].supplier_id,supplier.id);assert.equal(tasks[0].subtasks[0].supplier_id,supplier.id);
 parent=tasks[0];
 await assert.rejects(run('PATCH','/api/tasks/'+parent.id,{version:parent.version,owner_id:manager.id,supplier_id:supplier.id}),e=>e.status===400);
 parent=await run('PATCH','/api/tasks/'+parent.id,{version:parent.version,owner_id:manager.id,supplier_id:null});
 assert.equal(parent.owner_id,manager.id);assert.equal(parent.supplier_id,null);
 parent=await run('PATCH','/api/tasks/'+parent.id,{version:parent.version,owner_id:null,supplier_id:supplier.id});
 assert.equal(parent.owner_id,null);assert.equal(parent.supplier_id,supplier.id);
 parent=await run('PATCH','/api/tasks/'+parent.id,{version:parent.version,owner_id:null,supplier_id:null});
 assert.equal(parent.supplier_id,null);
 const userTask=await run('POST','/api/projects/'+p.id+'/tasks',{name:'Tarea existente',owner_id:manager.id});
 assert.equal(userTask.owner_id,manager.id);assert.equal(userTask.supplier_id,null);
 for(const path of ['/api/projects/'+p.id+'/tasks','/api/tasks/'+parent.id+'/subtasks']){
  await assert.rejects(run('POST',path,{name:'Inválida',supplier_id:'nonexistent'}),e=>e.status===404);
  await assert.rejects(run('POST',path,{name:'Inválida',owner_id:manager.id,supplier_id:supplier.id}),e=>e.status===400);
  await assert.rejects(run('POST',path,{name:'No autorizada',supplier_id:supplier.id},reader),e=>e.status===403);
 }
 const assigned=await run('GET','/api/projects/'+p.id+'/tasks');
 for(const task of assigned){
  for(const child of task.subtasks)await run('PATCH','/api/subtasks/'+child.id,{version:child.version,status:'done'});
 }
 for(const task of await run('GET','/api/projects/'+p.id+'/tasks'))await run('PATCH','/api/tasks/'+task.id,{version:task.version,status:'done'});
 assert.equal((await run('GET','/api/projects/'+p.id+'/closure')).tasks[0].subtasks[0].supplier_id,supplier.id);
 const events=await db.query("SELECT id FROM audit_events WHERE action='supplier.created'");
 assert.equal(events.length,2);
});
