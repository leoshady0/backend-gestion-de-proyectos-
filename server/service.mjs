import {importProjectSchedule} from './schedule-import.mjs';
import {randomUUID} from 'node:crypto';
import {allow,roles,fields,text,email,day,version,fail,passwordHash,publicUser,isUniqueError} from './security.mjs';
const editors=['admin','responsable'];
const scheduleSnapshotLimit=15;
const attachmentTypes={
 pdf:{mediaType:'application/pdf',signature:'255044462d'},
 xlsx:{mediaType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',signature:'504b0304',member:Buffer.from('xl/workbook.xml')},
 xls:{mediaType:'application/vnd.ms-excel',signature:'d0cf11e0a1b11ae1',member:Buffer.from('Workbook','utf16le'),alternate:Buffer.from('Book','utf16le')}
};
function expenseAttachmentType(name,content){
 const extension=name.split('.').pop().toLowerCase();
 if(!name.includes('.')||!Object.hasOwn(attachmentTypes,extension)||!Buffer.isBuffer(content))fail(415,'Elegí un archivo PDF o Excel (.xlsx o .xls).');
 const {mediaType,signature,member,alternate}=attachmentTypes[extension];
 if(content.subarray(0,signature.length/2).toString('hex')!==signature||
    (member&&!content.includes(member)&&!(alternate&&content.includes(alternate))))fail(415,'El contenido del archivo no coincide con su formato PDF o Excel.');
 return mediaType;
}
function expenseAttachments(db,projectId){
 return db.query('SELECT id,expense_id,name,category,size_bytes,created_at FROM expense_attachments WHERE project_id=? ORDER BY created_at,id',[projectId]);
}
const one=async(db,sql,args=[])=>{const row=(await db.query(sql,args))[0];if(!row)fail(404,'Registro no encontrado.');return row};
export async function audit(db,user,action,type,id,details={}){await db.query('INSERT INTO audit_events (id,actor_id,action,entity_type,entity_id,details,created_at) VALUES (?,?,?,?,?,?,?)',[randomUUID(),user?.id||null,action,type,id,JSON.stringify(details),Date.now()]);}
async function projectInput(db,body){
 fields(body,['name','description','due_date','business_unit_id','physical_location_id']);
 const project={name:text(body.name,'nombre',160,true),description:text(body.description??'','descripción',5000),due_date:day(body.due_date)};
 for(const kind of ['business_unit','physical_location']){
  const key=kind+'_id',id=body[key]??null;
  if(id!==null){
   text(id,key,100,true);
   if(!(await db.query('SELECT id FROM project_options WHERE id=? AND kind=?',[id,kind])).length)fail(400,'Unidad de negocio o ubicación física inválida.');
  }
  project[key]=id;
 }
 return project;
}
async function insertProject(db,user,body){const p=await projectInput(db,body),id=randomUUID();await db.query('INSERT INTO projects (id,name,description,due_date,business_unit_id,physical_location_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)',[id,p.name,p.description,p.due_date,p.business_unit_id,p.physical_location_id,user.id,Date.now()]);await audit(db,user,'project.created','project',id);return one(db,'SELECT * FROM projects WHERE id=?',[id])}
export async function bootstrapAdmin(db,body){const hash=await passwordHash(body.password);return db.transaction(async tx=>{if(tx.dialect==='postgresql')await tx.query('SELECT pg_advisory_xact_lock(180492)');if((await tx.query('SELECT id FROM users LIMIT 1')).length)fail(409,'La instalación ya tiene usuarios.');const id=randomUUID();await tx.query('INSERT INTO users (id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,?)',[id,email(body.email),text(body.name,'nombre',120,true),'admin',hash,Date.now()]);await audit(tx,{id},'installation.bootstrapped','user',id);return publicUser(await one(tx,'SELECT * FROM users WHERE id=?',[id]))})}
async function liveProject(db,id){return one(db,'SELECT * FROM projects WHERE id=? AND archived_at IS NULL'+(db.dialect==='postgresql'?' FOR UPDATE':''),[id])}
async function projectTasksWithSubtasks(db,projectId){
 const tasks=await db.query('SELECT * FROM tasks WHERE project_id=? AND deleted_at IS NULL ORDER BY created_at,id',[projectId]);
 const subtasks=await db.query('SELECT s.* FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE t.project_id=? AND t.deleted_at IS NULL ORDER BY s.created_at,s.id',[projectId]);
 const children=new Map(tasks.map(task=>[task.id,[]]));
 for(const subtask of subtasks)children.get(subtask.task_id).push(subtask);
 return tasks.map(task=>({...task,subtasks:children.get(task.id)}));
}
async function hydrateSchedule(db,id,payload){
 if(!payload)return;
 const rows=await db.query('SELECT s.id,s.status FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE t.project_id=? AND t.deleted_at IS NULL',[id]);
 const statuses=new Map(rows.map(row=>[row.id,row.status]));
 for(const row of payload.rows)if(statuses.has(row.id))row.status=statuses.get(row.id);
}
async function touchParentTask(db,taskId,status){
 await db.query("UPDATE tasks SET status=CASE WHEN status='done' AND ?<>'done' THEN 'doing' ELSE status END,version=version+1 WHERE id=?",[status,taskId]);
}
async function touchProject(db,id){await db.query('UPDATE projects SET version=version+1 WHERE id=?',[id])}
export async function service(db,user,method,path,body){
 const parts=path.split('/').filter(Boolean).slice(1);const [resource,id,child]=parts;
 if(resource==='users'){
  allow(user,['admin']);
  if(method==='GET'&&!id)return (await db.query('SELECT * FROM users ORDER BY name')).map(publicUser);
  if(method==='POST'&&!id){fields(body,['email','name','role','password']);if(!roles.includes(body.role))fail(400,'Perfil inválido.');const hash=await passwordHash(body.password),uid=randomUUID();try{await db.query('INSERT INTO users (id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,?)',[uid,email(body.email),text(body.name,'nombre',120,true),body.role,hash,Date.now()])}catch(e){if(isUniqueError(e))fail(409,'Ese correo ya está registrado.');throw e}await audit(db,user,'user.created','user',uid,{role:body.role});return publicUser(await one(db,'SELECT * FROM users WHERE id=?',[uid]));}
  if(method==='PATCH'&&id&&!child){fields(body,['version','name','role','active','password']);version(body.version);if(body.role!==undefined&&!roles.includes(body.role))fail(400,'Perfil inválido.');if(body.active!==undefined&&typeof body.active!=='boolean')fail(400,'Estado inválido.');
   await db.query("UPDATE users SET version=version WHERE role='admin' AND active=1");
   const current=await one(db,'SELECT * FROM users WHERE id=?',[id]);const role=body.role??current.role,active=body.active===undefined?current.active:Number(body.active);
   if(current.role==='admin'&&current.active&&(!active||role!=='admin')&&(await db.query("SELECT id FROM users WHERE role='admin' AND active=1")).length<=1)fail(409,'Debe quedar al menos un administrador activo.');
   const hash=body.password===undefined?current.password_hash:await passwordHash(body.password);
   const updated=await db.query('UPDATE users SET name=?,role=?,active=?,password_hash=?,version=version+1 WHERE id=? AND version=? RETURNING *',[body.name===undefined?current.name:text(body.name,'nombre',120,true),role,active,hash,id,body.version]);if(!updated.length)fail(409,'El usuario cambió. Recargá antes de guardar.');
   await db.query('DELETE FROM sessions WHERE user_id=?',[id]);await audit(db,user,'user.updated','user',id,{role,active:!!active,password_changed:body.password!==undefined});return publicUser(updated[0]);
  }
 }
 if(resource==='project-options'&&!id){
  if(method==='GET')return db.query('SELECT id,kind,name FROM project_options ORDER BY kind,name');
  if(method==='POST'){
   allow(user,['admin']);fields(body,['kind','name']);
   if(!['business_unit','physical_location'].includes(body.kind))fail(400,'Tipo de opción inválido.');
   const name=text(body.name,'nombre',160,true).replace(/\s+/g,' '),optionId=randomUUID();
   try{await db.query('INSERT INTO project_options (id,kind,name,name_key,created_by,created_at) VALUES (?,?,?,?,?,?)',[optionId,body.kind,name,name.normalize('NFKC').toLocaleLowerCase('es'),user.id,Date.now()])}
   catch(error){if(isUniqueError(error))fail(409,'Esta opción ya está registrada.');throw error}
   await audit(db,user,'project_option.created','project_option',optionId,{kind:body.kind,name});
   return {id:optionId,kind:body.kind,name};
  }
 }
 if(resource==='suppliers'&&!id){
  if(method==='GET')return db.query('SELECT id,name FROM suppliers ORDER BY name');
  if(method==='POST'){
   allow(user,editors);fields(body,['name']);
   const name=text(body.name,'nombre del proveedor',120,true).replace(/\s+/g,' '),nameKey=name.normalize('NFKC').toLocaleLowerCase('es'),supplierId=randomUUID();
   const inserted=await db.query('INSERT INTO suppliers (id,name,name_key,created_by,created_at) VALUES (?,?,?,?,?) ON CONFLICT(name_key) DO NOTHING RETURNING id,name',[supplierId,name,nameKey,user.id,Date.now()]);
   if(inserted.length){await audit(db,user,'supplier.created','supplier',supplierId,{name});return inserted[0]}
   return one(db,'SELECT id,name FROM suppliers WHERE name_key=?',[nameKey]);
  }
 }
 if(resource==='directory'&&method==='GET'&&!id)return db.query('SELECT id,name FROM users WHERE active=1 ORDER BY name');
 if(resource==='projects'){
  if(method==='GET'&&!id)return db.query('SELECT * FROM projects WHERE archived_at IS NULL ORDER BY created_at');
  if(method==='POST'&&!id){allow(user,['admin']);return insertProject(db,user,body)}
  if(id){
   if(child==='restore'&&method==='POST'&&parts.length===3){allow(user,['admin']);fields(body,['version','reason']);const restored=await db.query('UPDATE projects SET archived_at=NULL,version=version+1 WHERE id=? AND version=? AND archived_at IS NOT NULL RETURNING *',[id,version(body.version)]);if(!restored.length)fail(409,'No existe una versión archivada coincidente.');await audit(db,user,'project.restored','project',id,{reason:text(body.reason,'motivo',2000,true)});return restored[0]}
   const p=await liveProject(db,id);
   if(method==='GET'&&!child)return p;
   if(method==='PATCH'&&!child){allow(user,editors);fields(body,['version','name','description','due_date','business_unit_id','physical_location_id']);const input=await projectInput(db,{name:body.name??p.name,description:body.description??p.description,due_date:body.due_date??p.due_date,business_unit_id:body.business_unit_id===undefined?p.business_unit_id:body.business_unit_id,physical_location_id:body.physical_location_id===undefined?p.physical_location_id:body.physical_location_id});const rows=await db.query('UPDATE projects SET name=?,description=?,due_date=?,business_unit_id=?,physical_location_id=?,version=version+1 WHERE id=? AND version=? AND archived_at IS NULL RETURNING *',[input.name,input.description,input.due_date,input.business_unit_id,input.physical_location_id,id,version(body.version)]);if(!rows.length)fail(409,'El proyecto cambió. Recargá antes de guardar.');await audit(db,user,'project.updated','project',id);return rows[0]}
   if(method==='DELETE'&&!child){allow(user,['admin']);fields(body,['version','reason']);const rows=await db.query('UPDATE projects SET archived_at=?,version=version+1 WHERE id=? AND version=? AND archived_at IS NULL RETURNING id',[Date.now(),id,version(body.version)]);if(!rows.length)fail(409,'El proyecto cambió.');await audit(db,user,'project.archived','project',id,{reason:text(body.reason,'motivo',2000,true)});return {archived:true}}
   if(child==='schedule-imports'&&parts.length===3&&method==='POST'){allow(user,editors);return importProjectSchedule(db,user,p,body,(method,path,input)=>service(db,user,method,path,input),audit)}
   if(child==='tasks'&&parts.length===3){
    if(method==='GET')return projectTasksWithSubtasks(db,id);
    if(method==='POST'){allow(user,editors);const t=await taskInput(db,body),tid=randomUUID();await db.query('INSERT INTO tasks (id,project_id,name,description,status,priority,owner_id,supplier_id,due_date,start_date,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[tid,id,t.name,t.description,t.status,t.priority,t.owner_id,t.supplier_id,t.due_date,t.start_date,Date.now()]);await touchProject(db,id);await audit(db,user,'task.created','task',tid,{project_id:id});return one(db,'SELECT * FROM tasks WHERE id=?',[tid])}
   }
   if(child==='closure'&&method==='GET'&&parts.length===3){const tasks=await projectTasksWithSubtasks(db,id);if(!tasks.length||tasks.some(t=>t.status!=='done'||t.subtasks.some(s=>s.status!=='done')))fail(409,'Completa todas las tareas antes del cierre.');await audit(db,user,'project.closure_snapshot','project',id);return {project:p,tasks,records:(await db.query('SELECT * FROM project_records WHERE project_id=?',[id])).map(r=>({...r,payload:JSON.parse(r.payload)})),attachments:await expenseAttachments(db,id),generated_at:new Date().toISOString()}}
   if(child==='schedule'&&parts[3]==='versions'&&parts.length===5&&method==='GET'){
    const requestedVersion=Number(parts[4]);
    if(!/^\d+$/.test(parts[4])||!Number.isSafeInteger(requestedVersion)||requestedVersion<1)fail(400,'Versión inválida.');
    const saved=await one(db,'SELECT version, author_name, saved_at, payload FROM schedule_saves WHERE project_id=? AND version=?',[id,requestedVersion]);
    if(saved.payload===null)fail(404,'Esta versión solo conserva el registro de actualización.');
    return {...saved,project_name:p.name,payload:JSON.parse(saved.payload)};
   }
   if(child==='costs'&&parts[3]==='attachments'){
    if(method==='GET'&&parts.length===5)return one(db,'SELECT name,media_type,content FROM expense_attachments WHERE project_id=? AND id=?',[id,parts[4]]);
    if(method==='POST'&&parts.length===4){
     allow(user,editors);
     const expenseId=body.expenseId;
     const [record]=await db.query("SELECT payload FROM project_records WHERE project_id=? AND kind='costs'",[id]);
     if(!record||!JSON.parse(record.payload).expenses.some(expense=>expense.id===expenseId))fail(404,'El gasto no existe en este proyecto.');
     const name=text(body.name,'nombre del archivo',240,true),{category,content}=body;
     if(/[\u0000-\u001f\u007f/\\]/u.test(name))fail(400,'Nombre de archivo inválido.');
     if(!['Comparativo','Factura','Otro'].includes(category))fail(400,'Tipo de comprobante inválido.');
     const mediaType=expenseAttachmentType(name,content);
     const attachmentId=randomUUID(),createdAt=Date.now();
     await db.query('INSERT INTO expense_attachments (id,project_id,expense_id,name,category,media_type,size_bytes,content,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',[attachmentId,id,expenseId,name,category,mediaType,content.length,content,user.id,createdAt]);
     await touchProject(db,id);
     await audit(db,user,'costs.attachment_added','project',id,{expense_id:expenseId,attachment_id:attachmentId,category});
     return {id:attachmentId,expense_id:expenseId,name,category,size_bytes:content.length,created_at:createdAt};
    }
   }
   if(['schedule','costs'].includes(child)&&parts.length===3){
    if(method==='GET'){
     const [row]=await db.query('SELECT * FROM project_records WHERE project_id=? AND kind=?',[id,child]);
     const record=row?{...row,payload:JSON.parse(row.payload)}:{payload:null,version:0};
     if(child==='schedule')await hydrateSchedule(db,id,record.payload);
     if(child==='schedule')record.history=await db.query('SELECT version, author_name, saved_at, CASE WHEN payload IS NULL THEN 0 ELSE 1 END AS has_snapshot FROM schedule_saves WHERE project_id=? ORDER BY version DESC',[id]);
     if(child==='costs')record.attachments=await expenseAttachments(db,id);
     return record;
    }
    if(method==='PUT'){allow(user,editors);fields(body,['version','payload']);if(!Number.isInteger(body.version)||body.version<0)fail(400,'Versión inválida.');await validateRecord(db,child,body.payload);const existing=(await db.query('SELECT version, payload FROM project_records WHERE project_id=? AND kind=?',[id,child]))[0];if((existing?.version??0)!==body.version)fail(409,'El registro cambió. Recargá antes de guardar.');
     let budgetChange;
     if(child==='costs'){
      const previous=existing?JSON.parse(existing.payload):null;
      const next=body.payload;
      for(const expense of next.expenses){
       const old=previous?.expenses.find(row=>row.id===expense.id);
       const paidCents=expensePaidCents(expense),oldPaidCents=old?expensePaidCents(old):0;
       if(paidCents>Math.round(expenseDiscountSummary(expense).net*100)&&paidCents>oldPaidCents)fail(400,'El pago supera el saldo final después de descuentos.');
       if(old?.payments?.length&&(old.currency||previous.currency)!==(expense.currency||next.currency))fail(409,'Un gasto con pagos registrados debe conservar su moneda.');
      }
      const expenseIds=new Set(next.expenses.map(expense=>expense.id));
      if(previous?.expenses.some(expense=>!expenseIds.has(expense.id))){
       const linked=await db.query('SELECT DISTINCT expense_id FROM expense_attachments WHERE project_id=?',[id]);
       if(linked.some(attachment=>!expenseIds.has(attachment.expense_id)))fail(409,'El gasto tiene comprobantes asociados.');
      }
      const before=approvedBudget(previous), after=approvedBudget(next);
      const previousCurrency=previous?.currency??next.currency;
      const detailsChanged=['currency','amount','date','exchange_rate','exchange_quote_id'].some(key=>previous?.approvedBudgetDetails?.[key]!==next.approvedBudgetDetails?.[key]);
      if(detailsChanged||previous?.approvedBudget!==next.approvedBudget||before!==after||((before!==0||previous?.approvedBudget!==undefined)&&previousCurrency!==next.currency)){
       if(user.role!=='admin')fail(403,'Solo un administrador puede modificar el presupuesto aprobado.');
       budgetChange={previous_amount:before,previous_currency:previousCurrency,amount:after,currency:next.currency};
      }
     }
     if(child==='schedule')await hydrateSchedule(db,id,body.payload);
     const payload=JSON.stringify(body.payload), savedAt=Date.now(), nextVersion=body.version+1;
     if(existing){const rows=await db.query('UPDATE project_records SET payload=?,version=version+1,updated_by=?,updated_at=? WHERE project_id=? AND kind=? AND version=? RETURNING version',[payload,user.id,savedAt,id,child,body.version]);if(!rows.length)fail(409,'El registro cambió.')}else{try{await db.query('INSERT INTO project_records (project_id,kind,payload,updated_by,updated_at) VALUES (?,?,?,?,?)',[id,child,payload,user.id,savedAt])}catch(e){if(isUniqueError(e))fail(409,'El registro cambió.');throw e}}
     if(child==='schedule'){
      await db.query('INSERT INTO schedule_saves (project_id,version,author_name,saved_at,payload) VALUES (?,?,?,?,?)',[id,nextVersion,user.name,savedAt,payload]);
      await db.query('UPDATE schedule_saves SET payload=NULL WHERE project_id=? AND version<=? AND payload IS NOT NULL',[id,nextVersion-scheduleSnapshotLimit]);
     }
     await touchProject(db,id);await audit(db,user,'record.updated',child,id);
     if(budgetChange)await audit(db,user,'costs.budget_updated','project',id,budgetChange);
     return {version:nextVersion,payload:body.payload};
    }
   }
  }
 }
 if(resource==='tasks'&&id&&child==='subtasks'&&parts.length===3){
  const task=await one(db,'SELECT * FROM tasks WHERE id=? AND deleted_at IS NULL',[id]);
  await liveProject(db,task.project_id);
  await one(db,'SELECT id FROM tasks WHERE id=? AND deleted_at IS NULL',[task.id]);
  if(method==='GET')return db.query('SELECT * FROM subtasks WHERE task_id=? ORDER BY created_at,id',[id]);
  if(method==='POST'){
   allow(user,editors);const input=await taskInput(db,body),subtaskId=randomUUID();
   await db.query('INSERT INTO subtasks (id,task_id,name,description,status,priority,owner_id,supplier_id,due_date,start_date,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[subtaskId,id,input.name,input.description,input.status,input.priority,input.owner_id,input.supplier_id,input.due_date,input.start_date,Date.now()]);
   await touchParentTask(db,id,input.status);await touchProject(db,task.project_id);
   await audit(db,user,'subtask.created','subtask',subtaskId,{task_id:id,project_id:task.project_id});
   return one(db,'SELECT * FROM subtasks WHERE id=?',[subtaskId]);
  }
 }
 if(resource==='subtasks'&&id&&!child&&method==='PATCH'){
  allow(user,editors);
  const subtask=await one(db,'SELECT * FROM subtasks WHERE id=?',[id]);
  const task=await one(db,'SELECT * FROM tasks WHERE id=? AND deleted_at IS NULL',[subtask.task_id]);
  await liveProject(db,task.project_id);
  await one(db,'SELECT id FROM tasks WHERE id=? AND deleted_at IS NULL',[task.id]);
  fields(body,['version','name','description','status','priority','owner_id','due_date','start_date','supplier_id']);
  const {version:ignored,...changes}=body,input=await taskInput(db,{...subtask,...changes},true);
  const rows=await db.query('UPDATE subtasks SET name=?,description=?,status=?,priority=?,owner_id=?,supplier_id=?,due_date=?,start_date=?,version=version+1 WHERE id=? AND version=? RETURNING *',[input.name,input.description,input.status,input.priority,input.owner_id,input.supplier_id,input.due_date,input.start_date,id,version(body.version)]);
  if(!rows.length)fail(409,'La subtarea cambió. Recargá antes de guardar.');
  await touchParentTask(db,task.id,input.status);await touchProject(db,task.project_id);
  await audit(db,user,'subtask.updated','subtask',id,{task_id:task.id,project_id:task.project_id});
  return rows[0];
 }
 if(resource==='tasks'&&id&&!child){const task=await one(db,'SELECT * FROM tasks WHERE id=? AND deleted_at IS NULL',[id]);await liveProject(db,task.project_id);allow(user,editors);
  if(method==='PATCH'){fields(body,['version','name','description','status','priority','owner_id','due_date','start_date','supplier_id']);const {version:ignored,...changes}=body,t=await taskInput(db,{...task,...changes},true);if(t.status==='done'&&(await db.query("SELECT id FROM subtasks WHERE task_id=? AND status<>'done'",[id])).length)fail(409,'Completá las subtareas antes de completar la tarea.');const rows=await db.query('UPDATE tasks SET name=?,description=?,status=?,priority=?,owner_id=?,supplier_id=?,due_date=?,start_date=?,version=version+1 WHERE id=? AND version=? RETURNING *',[t.name,t.description,t.status,t.priority,t.owner_id,t.supplier_id,t.due_date,t.start_date,id,version(body.version)]);if(!rows.length)fail(409,'La tarea cambió. Recargá antes de guardar.');await touchProject(db,task.project_id);await audit(db,user,'task.updated','task',id,{project_id:task.project_id});return rows[0]}
  if(method==='DELETE'){fields(body,['version']);const rows=await db.query('UPDATE tasks SET deleted_at=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL RETURNING id',[Date.now(),id,version(body.version)]);if(!rows.length)fail(409,'La tarea cambió.');await touchProject(db,task.project_id);await audit(db,user,'task.archived','task',id,{project_id:task.project_id});return {archived:true}}
 }
 if(resource==='requests'){
  if(method==='GET'&&!id){allow(user,editors);return user.role==='admin'?db.query('SELECT * FROM project_requests ORDER BY created_at'):db.query('SELECT * FROM project_requests WHERE requested_by=? ORDER BY created_at',[user.id])}
  if(method==='POST'&&!id){allow(user,editors);fields(body,['kind','project_id','project','reason']);if(!['create','delete'].includes(body.kind))fail(400,'Tipo de solicitud inválido.');const rid=randomUUID();let payload={},pid=null,pversion=null;
   if(body.kind==='create'){if(body.project_id!==undefined)fail(400,'No indiques proyecto existente.');payload=await projectInput(db,body.project)}else{pid=text(body.project_id,'proyecto',100,true);const p=await liveProject(db,pid);pversion=p.version;if(body.project!==undefined)fail(400,'No se admite contenido de proyecto en una eliminación.');}
   try{await db.query('INSERT INTO project_requests (id,kind,project_id,payload,project_version,reason,requested_by,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',[rid,body.kind,pid,JSON.stringify(payload),pversion,text(body.reason,'motivo',2000,true),user.id,'pending',Date.now()])}catch(e){if(isUniqueError(e))fail(409,'Ya existe una solicitud de eliminación pendiente.');throw e}await audit(db,user,'request.created','request',rid,{kind:body.kind,project_id:pid});return one(db,'SELECT * FROM project_requests WHERE id=?',[rid])}
  if(method==='POST'&&id&&['approve','reject'].includes(child)&&parts.length===3){allow(user,['admin']);fields(body,['note']);const request=await one(db,'SELECT * FROM project_requests WHERE id=?',[id]);
   const rows=await db.query("UPDATE project_requests SET status=?,reviewed_by=?,review_note=?,reviewed_at=? WHERE id=? AND status='pending' RETURNING id",[child==='approve'?'approved':'rejected',user.id,text(body.note??'','nota',2000),Date.now(),id]);if(!rows.length)fail(409,'La solicitud ya fue resuelta.');let project=null;
   if(child==='approve'){if(request.kind==='create')project=await insertProject(db,user,JSON.parse(request.payload));else{const archived=await db.query('UPDATE projects SET archived_at=?,version=version+1 WHERE id=? AND version=? AND archived_at IS NULL RETURNING id',[Date.now(),request.project_id,request.project_version]);if(!archived.length)fail(409,'El proyecto cambió desde la solicitud. Rechazá esta solicitud y pedí una nueva.');await audit(db,user,'project.archived','project',request.project_id,{request_id:id})}}
   await audit(db,user,'request.'+(child==='approve'?'approved':'rejected'),'request',id);return {request:await one(db,'SELECT * FROM project_requests WHERE id=?',[id]),project};
  }
 }
 if(resource==='audit'&&method==='GET'&&!id){allow(user,['admin']);return db.query('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 200')}
 fail(404,'Ruta no encontrada.');
}
async function taskInput(db,body,merged=false){if(!merged)fields(body,['name','description','status','priority','owner_id','due_date','start_date','supplier_id']);const status=body.status??'todo',priority=body.priority??'Media';if(!['todo','doing','done'].includes(status)||!['Alta','Media','Baja'].includes(priority))fail(400,'Estado o prioridad inválidos.');let owner=body.owner_id??null;const supplier=body.supplier_id??null;if(owner!==null&&supplier!==null)fail(400,'Elegí un funcionario o un proveedor como responsable.');if(supplier!==null){text(supplier,'proveedor responsable',100,true);await one(db,'SELECT id FROM suppliers WHERE id=?',[supplier])}if(owner!==null){text(owner,'responsable',100,true);await one(db,'SELECT id FROM users WHERE id=? AND active=1',[owner])}const start=day(body.start_date),end=day(body.due_date);if(start&&end&&end<start)fail(400,'La fecha de fin debe ser posterior al inicio.');return {start_date:start,name:text(body.name,'nombre',160,true),description:text(body.description??'','descripción',5000),status,priority,owner_id:owner,supplier_id:supplier,due_date:day(body.due_date)}}
async function validateSavedQuote(db,currency,record){
 if(record.exchange_quote_id===undefined)return;
 if(currency!=='USD')fail(400,'La cotización automática corresponde a gastos en USD.');
 const id=text(record.exchange_quote_id,'cotización',100,true);
 const [quote]=await db.query('SELECT rate,quotation_date FROM exchange_quotes WHERE id=?',[id]);
 if(!quote||quote.quotation_date!==record.date||Number(quote.rate)!==record.exchange_rate)fail(400,'La cotización no corresponde a la fecha o al importe de cambio. Consultala nuevamente.');
}
async function validateBudgetDetails(db,payload){
 const details=payload.approvedBudgetDetails;
 if(details===undefined)return;
 fields(details,['currency','amount','date','exchange_rate','exchange_quote_id']);
 if(!['PYG','USD'].includes(details.currency)||!Number.isFinite(details.amount)||details.amount<0||details.amount>1e12||Math.abs(details.amount*100-Math.round(details.amount*100))>.01)fail(400,'Presupuesto aprobado inválido.');
 if(!day(details.date))fail(400,'Indicá la fecha de emisión del presupuesto aprobado.');
 validateExchangeRate(details.currency,details.exchange_rate);
 await validateSavedQuote(db,details.currency,details);
 const converted=Math.round(details.amount*(details.currency==='USD'?details.exchange_rate:1)*100)/100;
 if(payload.currency!=='PYG'||!Number.isFinite(payload.approvedBudget)||Math.abs(converted-payload.approvedBudget)>.001)fail(400,'El presupuesto en Gs. no coincide con el importe y su cotización.');
}
function validateExchangeRate(currency,rate){
 if(currency==='USD'&&(!Number.isFinite(rate)||rate<=0||rate>1e6||Math.abs(rate*10000-Math.round(rate*10000))>.01))fail(400,'Indicá una cotización válida en Gs. por USD, con hasta cuatro decimales.');
 if(currency!=='USD'&&rate!==undefined&&rate!==1)fail(400,'Los importes en Gs. usan cambio 1.');
}
function expenseDiscountValue(discount,originalAmount){
 if(discount.kind==='percent')return Math.round(originalAmount*discount.value)/100;
 if(discount.kind==='quantity')return Math.round(originalAmount*(discount.original_quantity-discount.used_quantity)/discount.original_quantity*100)/100;
 return Number(discount.value);
}
function expenseDiscountSummary(expense){
 const discount=(expense.discounts||[]).reduce((cents,item)=>cents+Math.round(expenseDiscountValue(item,expense.amount)*100),0)/100;
 return {original:Number(expense.amount),discount,net:Math.round((expense.amount-discount)*100)/100};
}
function expensePaidCents(expense){
 return Array.isArray(expense.payments)?expense.payments.reduce((sum,payment)=>sum+Math.round(payment.amount*100),0):expense.status==='Pagado'?Math.round(expense.amount*100):0;
}
function validateExpenseDiscounts(expense){
 if(expense.discounts===undefined)return;
 if(!Array.isArray(expense.discounts)||expense.discounts.length>1000)fail(400,'Listado de descuentos inválido.');
 const ids=new Set();let totalCents=0;
 for(const discount of expense.discounts){
  fields(discount,['id','kind','date','reason','value','original_quantity','used_quantity','unit']);
  if(!['amount','percent','quantity'].includes(discount.kind))fail(400,'Tipo de descuento inválido.');
  fields(discount,['id','kind','date','reason',...(discount.kind==='quantity'?['original_quantity','used_quantity','unit']:['value'])]);
  const id=text(discount.id,'identificador del descuento',100,true);
  if(ids.has(id))fail(400,'Descuento duplicado.');ids.add(id);
  text(discount.reason,'motivo del descuento',2000,true);
  if(!day(discount.date))fail(400,'Indicá la fecha del descuento.');
  if(discount.kind==='quantity'){
   text(discount.unit,'unidad de medida',30,true);
   if(!Number.isFinite(discount.original_quantity)||discount.original_quantity<=0||discount.original_quantity>1e9||!Number.isFinite(discount.used_quantity)||discount.used_quantity<0||discount.used_quantity>discount.original_quantity)fail(400,'La cantidad utilizada debe estar entre cero y la cantidad contratada.');
  }else{
   const value=discount.value;
   if(!Number.isFinite(value)||value<0||value>(discount.kind==='percent'?100:expense.amount))fail(400,'Descuento inválido.');
   if(discount.kind==='amount'&&Math.abs(value*100-Math.round(value*100))>.01)fail(400,'El descuento admite hasta dos decimales.');
  }
  totalCents+=Math.round(expenseDiscountValue(discount,expense.amount)*100);
  if(totalCents>Math.round(expense.amount*100))fail(400,'Los descuentos superan el importe original del gasto.');
 }
}
async function validateExpensePayments(db,expense){
 if(expense.payments===undefined){
  if(expense.status==='Pago parcial')fail(400,'Registrá los pagos para indicar un pago parcial.');
  return;
 }
 if(!Array.isArray(expense.payments)||expense.payments.length>1000)fail(400,'Listado de pagos inválido.');
 const ids=new Set();let paidCents=0;
 for(const payment of expense.payments){
  fields(payment,['id','amount','date','notes','exchange_rate','exchange_quote_id']);
  await validateSavedQuote(db,expense.currency,payment);
  validateExchangeRate(expense.currency,payment.exchange_rate);
  const id=text(payment.id,'identificador del pago',100,true);
  if(ids.has(id))fail(400,'Pago duplicado.');ids.add(id);
  if(!Number.isFinite(payment.amount)||payment.amount<=0||payment.amount>1e12||Math.abs(payment.amount*100-Math.round(payment.amount*100))>.01)fail(400,'Importe del pago inválido.');
  if(!day(payment.date))fail(400,'La fecha del pago es obligatoria.');
  text(payment.notes??'','detalle del pago',2000);
  paidCents+=Math.round(payment.amount*100);
 }
 const totalCents=Math.round(expenseDiscountSummary(expense).net*100);
 if(paidCents>Math.round(expense.amount*100))fail(400,'Los pagos superan el importe del gasto. Corregí el importe o los pagos.');
 expense.status=paidCents>=totalCents?'Pagado':paidCents>0?'Pago parcial':'Pendiente';
}
function approvedBudget(costs){
 return costs?.approvedBudget??(costs?.quotes.reduce((cents,quote)=>cents+(quote.approved?Math.round(quote.amount*100):0),0)??0)/100;
}
async function validateRecord(db,kind,payload){
 if(kind==='costs'){
  fields(payload,['currency','quotes','expenses','suppliers','conclusion','approvedBudget','approvedBudgetDetails']);if(!['PYG','USD','EUR','ARS','BRL'].includes(payload.currency))fail(400,'Moneda inválida.');text(payload.conclusion??'','conclusión',5000);
  await validateBudgetDetails(db,payload);
  const budget=payload.approvedBudget;
  if(budget!==undefined&&(!Number.isFinite(budget)||budget<0||budget>1e12||Math.abs(budget*100-Math.round(budget*100))>.01))fail(400,'Presupuesto aprobado inválido.');
  for(const key of ['quotes','expenses','suppliers'])if(!Array.isArray(payload[key])||payload[key].length>1000)fail(400,'Listado inválido.');
  const ids=new Set();for(const [key,rows] of [['quotes',payload.quotes],['expenses',payload.expenses],['suppliers',payload.suppliers]])for(const row of rows){const id=text(row.id,'id',100,true);if(ids.has(id))fail(400,'Identificador duplicado.');ids.add(id);
   if(key==='suppliers'){fields(row,['id','name','taxId','contact']);text(row.name,'proveedor',120,true);text(row.taxId??'','identificación',60);text(row.contact??'','contacto',160);continue}
   fields(row,key==='quotes'?['id','concept','supplier','amount','date','category','notes','approved']:['id','concept','supplier','amount','date','category','notes','status','invoice','payments','currency','exchange_rate','exchange_quote_id','discounts']);text(row.concept,'concepto',160,true);text(row.supplier??'','proveedor',120);day(row.date);text(row.notes??'','notas',2000);if(!Number.isFinite(row.amount)||row.amount<=0||row.amount>1e12||Math.abs(row.amount*100-Math.round(row.amount*100))>.01)fail(400,'Importe inválido.');if(!['Base','Adicional'].includes(row.category))fail(400,'Categoría inválida.');if(key==='expenses'){if(!['Pagado','Pendiente','Pago parcial'].includes(row.status))fail(400,'Estado de pago inválido.');text(row.invoice??'','factura',80);validateExpenseDiscounts(row);if(row.currency!==undefined&&!['PYG','USD'].includes(row.currency))fail(400,'Elegí guaraníes o dólares.');validateExchangeRate(row.currency,row.exchange_rate);if(row.currency==='USD'&&!day(row.date))fail(400,'La fecha del gasto en USD es obligatoria.');await validateSavedQuote(db,row.currency,row);await validateExpensePayments(db,row)}else if(typeof row.approved!=='boolean')fail(400,'Selección de cotización inválida.');
  }
  const approved=new Set();for(const row of payload.quotes.filter(q=>q.approved)){const k=row.category+'|'+row.concept.trim().toLowerCase();if(approved.has(k))fail(400,'Solo una cotización seleccionada por concepto y categoría.');approved.add(k)}
 }else{
  fields(payload,['start','unit','calendarDays','weeks','rows','incidents']);day(payload.start);if(!['days','weeks'].includes(payload.unit)||!Number.isInteger(payload.calendarDays)||payload.calendarDays<1||payload.calendarDays>3660||!Array.isArray(payload.rows)||payload.rows.length>500||!Array.isArray(payload.incidents)||payload.incidents.length>2000)fail(400,'Cronograma inválido.');
  const ids=new Set(), activityIds=new Set(), groupIds=new Set();
  for(const row of payload.rows){
   fields(row,['id','name','group','activeDays','active','status','groupId']);
   const id=text(row.id,'id',100,true);
   if(ids.has(id))fail(400,'Actividad duplicada.');
   ids.add(id);
   text(row.name,'actividad',200,true);
   if(typeof row.group!=='boolean'||!Array.isArray(row.activeDays)||row.activeDays.length>3660||row.activeDays.some(d=>!Number.isInteger(d)||d<1||d>payload.calendarDays)||new Set(row.activeDays).size!==row.activeDays.length)fail(400,'Días de actividad inválidos.');
   if(row.status!==undefined&&!['todo','doing','done','delayed'].includes(row.status))fail(400,'Estado de actividad inválido.');
   if(row.group)groupIds.add(id);
   else activityIds.add(id);
  }
  for(const row of payload.rows){
   if(row.groupId==null)continue;
   if(row.group||!groupIds.has(row.groupId))fail(400,'El rubro de la actividad no existe en este cronograma.');
  }
  const incidentIds=new Set();
  for(const event of payload.incidents){
   fields(event,['id','date','type','text','author','createdAt','activityId']);
   const id=text(event.id,'id',100,true);
   if(incidentIds.has(id))fail(400,'Incidencia duplicada.');
   incidentIds.add(id);
   day(event.date);
   if(!['rain','delay','incident','change','note'].includes(event.type))fail(400,'Incidencia inválida.');
   if(event.activityId!==undefined&&!activityIds.has(event.activityId))fail(400,'La actividad de la incidencia no existe en este cronograma.');
   text(event.text,'detalle',3000,true);
   text(event.author,'autor',120,true);
  }
 }
}
