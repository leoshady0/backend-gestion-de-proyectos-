import {randomUUID} from 'node:crypto';
import {fields,text,day,version,fail} from './security.mjs';
function activityDays(start,end,weekdays){
 const dates=[];
 for(let time=Date.parse(start+'T12:00:00Z');time<=Date.parse(end+'T12:00:00Z');time+=86400000){
  const date=new Date(time),weekday=date.getUTCDay();
  if(!weekdays||weekday!==0&&weekday!==6)dates.push(date.toISOString().slice(0,10));
  if(dates.length>3660)fail(400,'El cronograma supera el período permitido.');
 }
 return dates;
}
export async function importProjectSchedule(db,user,project,body,execute,audit){
 fields(body,['project_version','source_name','source_hash','groups','weekdays']);
 const sourceName=text(body.source_name,'nombre del PDF',240,true);
 if(typeof body.source_hash!=='string'||!/^[a-f0-9]{64}$/.test(body.source_hash))fail(400,'Identificación del archivo inválida.');
 const [previous]=await db.query('SELECT id,task_count,subtask_count FROM schedule_imports WHERE project_id=? AND source_hash=?',[project.id,body.source_hash]);
 if(previous)return {import_id:previous.id,task_count:previous.task_count,subtask_count:previous.subtask_count,already_imported:true};
 if(version(body.project_version)!==Number(project.version))fail(409,'El proyecto cambió. Actualizá los datos y revisá la importación.');
 if(typeof body.weekdays!=='boolean'||!Array.isArray(body.groups)||!body.groups.length||body.groups.length>100)fail(400,'La lista de tareas del cronograma es inválida.');
 const codes=new Set(),all=[];
 for(const group of body.groups){
  fields(group,['code','name','activities']);text(group.name,'tarea principal',160,true);
  const code=text(group.code,'código de rubro',40,true);
  if(codes.has(code))fail(400,'Código de actividad repetido.');codes.add(code);
  if(!Array.isArray(group.activities)||!group.activities.length)fail(400,'Cada tarea principal debe tener subtareas.');
  for(const activity of group.activities){
   fields(activity,['code','name','start_date','end_date']);
   const childCode=text(activity.code,'código de actividad',40,true);
   if(codes.has(childCode))fail(400,'Código de actividad repetido.');codes.add(childCode);
   text(activity.name,'subtarea',160,true);
   const start=day(activity.start_date),end=day(activity.end_date);
   if(!start||!end||end<start)fail(400,'Revisá las fechas de las subtareas.');
   if(!activityDays(start,end,body.weekdays).length)fail(400,'Una actividad no tiene días programados con el calendario elegido.');
   all.push(activity);
  }
 }
 if(all.length+body.groups.length>500)fail(400,'La importación admite hasta 500 filas entre tareas y subtareas.');
 const [scheduleRecord]=await db.query("SELECT version,payload FROM project_records WHERE project_id=? AND kind='schedule'",[project.id]);
 const existing=scheduleRecord?JSON.parse(scheduleRecord.payload):null;
 const start=[...(existing?[existing.start]:[]),...all.map(row=>row.start_date)].sort()[0];
 const end=[...(existing?[new Date(Date.parse(existing.start+'T12:00:00Z')+(existing.calendarDays-1)*86400000).toISOString().slice(0,10)]:[]),...all.map(row=>row.end_date)].sort().at(-1);
 const calendarDays=Math.round((Date.parse(end)-Date.parse(start))/86400000)+1;
 if(calendarDays>3660||(existing?.rows.length||0)+all.length+body.groups.length>500)fail(400,'El cronograma resultante supera el tamaño permitido.');
 const shift=existing?Math.round((Date.parse(existing.start)-Date.parse(start))/86400000):0;
 const schedule={start,unit:existing?.unit||'days',calendarDays,weeks:Math.ceil(calendarDays/7),rows:(existing?.rows||[]).map(row=>({...row,activeDays:row.activeDays.map(value=>value+shift),active:[...new Set(row.activeDays.map(value=>Math.ceil((value+shift)/7)))]})),incidents:existing?.incidents||[]};
 let createdAt=Date.now();
 for(const group of body.groups){
  const dates=group.activities.flatMap(activity=>[activity.start_date,activity.end_date]).sort();
  const parent=await execute('POST','/api/projects/'+project.id+'/tasks',{name:group.name,description:'Importado de '+sourceName+' · Rubro '+group.code,start_date:dates[0],due_date:dates.at(-1)});
  const groupId=randomUUID();
  schedule.rows.push({id:groupId,name:group.name,group:true,activeDays:[]});
  for(const activity of group.activities){
   const child=await execute('POST','/api/tasks/'+parent.id+'/subtasks',{name:activity.name,description:'Importado de '+sourceName+' · Actividad '+activity.code,start_date:activity.start_date,due_date:activity.end_date});
   // Keep the document order when several inserts share the same millisecond.
   createdAt=Math.max(Date.now(),createdAt+1);
   await db.query('UPDATE subtasks SET created_at=? WHERE id=?',[createdAt,child.id]);
   const activeDays=activityDays(activity.start_date,activity.end_date,body.weekdays).map(date=>Math.round((Date.parse(date)-Date.parse(start))/86400000)+1);
   schedule.rows.push({id:child.id,name:activity.name,group:false,groupId,status:'todo',activeDays,active:[...new Set(activeDays.map(value=>Math.ceil(value/7)))]});
  }
 }
 await execute('PUT','/api/projects/'+project.id+'/schedule',{version:scheduleRecord?.version??0,payload:schedule});
 const importId=randomUUID();
 await db.query('INSERT INTO schedule_imports (id,project_id,source_hash,source_name,task_count,subtask_count,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)',[importId,project.id,body.source_hash,sourceName,body.groups.length,all.length,user.id,Date.now()]);
 await audit(db,user,'schedule.imported','project',project.id,{import_id:importId,source_name:sourceName,task_count:body.groups.length,subtask_count:all.length});
 return {import_id:importId,task_count:body.groups.length,subtask_count:all.length,already_imported:false};
}
