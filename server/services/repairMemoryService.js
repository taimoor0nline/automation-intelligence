const crypto=require('crypto');
const db=require('../db');
const clean=(v,max=500)=>String(v??'').trim().slice(0,max);
const uuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v||''));
function normalize(input){
 if(!input||typeof input!=='object')return null;
 const failureSignature=clean(input.failureSignature||input.signature,300);
 const originalSelector=clean(input.originalSelector||input.oldSelector,400);
 const replacementSelector=clean(input.replacementSelector||input.newSelector,400);
 const pagePath=clean(input.pagePath||'/',250);
 if(!failureSignature||!originalSelector||!replacementSelector||originalSelector===replacementSelector)return null;
 if(!pagePath.startsWith('/')||pagePath.startsWith('//'))return null;
 const fingerprint=crypto.createHash('sha256').update(JSON.stringify([failureSignature,originalSelector,pagePath])).digest('hex');
 return {fingerprint,failureSignature,originalSelector,replacementSelector,pagePath};
}
function isVerified(entry){
 return entry?.verified===true||entry?.validationStatus==='PASSED'||entry?.validation?.status==='PASSED';
}
async function captureVerified({client,projectId,session,runId,userId}){
 if(!db.isConfigured()||!uuid(projectId)||!uuid(runId))return 0;
 const entries=[...(Array.isArray(session.validatedRepairMemory)?session.validatedRepairMemory:[]),...(Array.isArray(session.repairLearning?.repairs)?session.repairLearning.repairs:[])];
 if(!entries.length)return 0;
 const outcome=await client.query('select count(*)::int as total,count(*) filter(where passed=true)::int as passed from test_results where run_id=$1',[runId]);
 if(!outcome.rows[0].total||outcome.rows[0].passed!==outcome.rows[0].total)return 0;
 let count=0;const seen=new Set();
 for(const entry of entries){
  if(!isVerified(entry))continue;
  const item=normalize(entry);if(!item||seen.has(item.fingerprint))continue;seen.add(item.fingerprint);
  const sourceRun=clean(entry.validationRunId||entry.runId||entry.validation?.runId,100);
  if(sourceRun!==String(runId)&&sourceRun!==clean(session.executionProgress?.runId,100))continue;
  const row=await client.query(`update ai_repair_memory m
    set status='VERIFIED',verification_source='APPLIED_PASSING_RUN',verification_run_id=$3,verified_at=now(),updated_at=now()
    where m.project_id=$1 and m.fingerprint=$2 and m.status='CANDIDATE'
      and exists(select 1 from ai_repair_reuse_events e where e.memory_id=m.id and e.project_id=$1 and e.run_id=$3 and e.event_type='APPLIED')
    returning m.id`,[projectId,item.fingerprint,runId]);
  if(row.rowCount){
   count++;
   const event=await client.query("insert into ai_repair_reuse_events(memory_id,project_id,run_id,event_type,actor_id) values($1,$2,$3,'SUCCEEDED',$4) on conflict do nothing returning id",[row.rows[0].id,projectId,runId,uuid(userId)?userId:null]);
   if(event.rowCount)await client.query('update ai_repair_memory set success_count=success_count+1,last_used_at=now() where id=$1',[row.rows[0].id]);
  }
 }
 return count;
}
// Learning scope: PROJECT (this project only, default) or GLOBAL (shared with all projects).
const SCOPES=new Set(['PROJECT','GLOBAL']);
const scopeOf=value=>SCOPES.has(String(value||'').toUpperCase())?String(value).toUpperCase():'PROJECT';
async function propose({projectId,entry,userId}){
 if(!db.isConfigured()||!uuid(projectId))throw Error('Database and project required');
 const item=normalize(entry);if(!item)throw Error('Failure signature and distinct selectors with a valid page path are required');
 const r=await db.query(`insert into ai_repair_memory(project_id,fingerprint,failure_signature,original_selector,replacement_selector,page_path,created_by,scope)
 values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(project_id,fingerprint) do update set updated_at=now(),updated_by=excluded.created_by
 returning id,status,scope,failure_signature,original_selector,replacement_selector,page_path`,
 [projectId,item.fingerprint,item.failureSignature,item.originalSelector,item.replacementSelector,item.pagePath,uuid(userId)?userId:null,scopeOf(entry?.scope)]);
 return r.rows[0];
}
// Change a learning's scope. Only the project that owns the learning can change it.
async function setScope({projectId,memoryId,scope,userId}){
 if(!db.isConfigured()||!uuid(projectId)||!uuid(memoryId))throw Error('Valid project and learning IDs required');
 if(!SCOPES.has(String(scope||'').toUpperCase()))throw Object.assign(Error('Scope must be PROJECT or GLOBAL'),{statusCode:400});
 const r=await db.query('update ai_repair_memory set scope=$1,updated_at=now(),updated_by=$4 where id=$2 and project_id=$3 returning id,scope',[String(scope).toUpperCase(),memoryId,projectId,uuid(userId)?userId:null]);
 if(!r.rowCount)throw Object.assign(Error('Learning not found in this project'),{statusCode:404});
 return r.rows[0];
}
async function verifyApplied({projectId,memoryId,runId,userId}){
 if(!db.isConfigured()||!uuid(projectId)||!uuid(memoryId)||!uuid(runId))throw Error('Valid project, memory and run IDs required');
 return db.withTransaction(async client=>{
  const record=await client.query('select id,status from ai_repair_memory where id=$1 and project_id=$2 for update',[memoryId,projectId]);
  if(!record.rowCount||record.rows[0].status==='REVOKED')throw Error('Repair memory unavailable or revoked');
  const applied=await client.query("select 1 from ai_repair_reuse_events where memory_id=$1 and run_id=$2 and event_type='APPLIED'",[memoryId,runId]);
  if(!applied.rowCount)throw Error('Repair must have an APPLIED event before verification');
  const run=await client.query('select id from test_runs where id=$1 and project_id=$2',[runId,projectId]);
  if(!run.rowCount)throw Error('Run does not belong to project');
  const outcomes=await client.query('select count(*)::int as total,count(*) filter(where passed=true)::int as passed from test_results where run_id=$1',[runId]);
  if(!outcomes.rows[0].total||outcomes.rows[0].passed!==outcomes.rows[0].total)throw Error('Verification requires a completed run with all test results passing');
  await client.query("update ai_repair_memory set status='VERIFIED',verification_source='APPLIED_PASSING_RUN',verification_run_id=$2,verified_at=now(),updated_at=now() where id=$1",[memoryId,runId]);
  const event=await client.query("insert into ai_repair_reuse_events(memory_id,project_id,run_id,event_type,actor_id) values($1,$2,$3,'SUCCEEDED',$4) on conflict do nothing returning id",[memoryId,projectId,runId,uuid(userId)?userId:null]);
  if(event.rowCount)await client.query('update ai_repair_memory set success_count=success_count+1,last_used_at=now() where id=$1',[memoryId]);
  return {verified:true};
 });
}
// A repair that passed its browser check → one VERIFIED learning in the AI learning tab (this project, Local).
// It stores what changed in plain words: the steps/checks before and after. Never stores a real password
// (saved credentials are written as "saved password"/"saved username", only typed fake values appear).
function stepText(step){
 const o=String(step?.operation||'').toUpperCase(),sel=clean(step?.selector||step?.elementRef||'',160),v=step?.value;
 if(o==='NAVIGATE')return 'open '+clean(step.path||'/',120);
 if(o==='TYPE_RUNTIME_CREDENTIAL')return 'type saved '+clean(step.credential||'credential',20)+' into '+sel;
 if(o==='TYPE')return 'type "'+clean(v,60)+'" into '+sel;
 if(o==='LOGIN_VALID')return 'sign in with the saved user';
 return o.toLowerCase().replace(/_/g,' ')+(sel?' '+sel:'')+(v!=null&&v!==''?' "'+clean(v,60)+'"':'');
}
function planSteps(tc){
 const plan=tc?.automationReadiness?.automationPlan||{};
 const acts=(plan.actions||tc?.canonicalIr?.actions||[]).map(stepText);
 const checks=(plan.assertions||tc?.canonicalIr?.assertions||[]).map(s=>'check: '+stepText(s));
 return [...acts,...checks];
}
async function recordVerifiedRepair({projectId,original,candidate,failureSignature,userId}){
 if(!db.isConfigured()||!uuid(projectId))return null;
 const before=planSteps(original),after=planSteps(candidate);
 const removed=before.filter(s=>!after.includes(s)),added=after.filter(s=>!before.includes(s));
 if(!removed.length&&!added.length)return null;
 const oldText=clean(removed.join('; ')||'(nothing removed)',400),newText=clean(added.join('; ')||'(nothing added)',400);
 const nav=(candidate?.automationReadiness?.automationPlan?.actions||candidate?.canonicalIr?.actions||[]).find(a=>String(a?.operation||'').toUpperCase()==='NAVIGATE');
 const pagePath=clean(nav?.path||'/',250).startsWith('/')?clean(nav?.path||'/',250):'/';
 return insertLearning({projectId,oldText,newText,pagePath,signature:failureSignature,userId,source:'REPAIR_REGRESSION_PASSED'});
}
async function insertLearning({projectId,oldText,newText,pagePath,signature,userId,source}){
 signature=clean(signature||'repair',300)||'repair';
 const fingerprint=crypto.createHash('sha256').update(JSON.stringify([signature,oldText,newText,pagePath])).digest('hex');
 const r=await db.query(`insert into ai_repair_memory(project_id,fingerprint,failure_signature,original_selector,replacement_selector,page_path,status,verification_source,verified_at,success_count,created_by,scope)
  values($1,$2,$3,$4,$5,$6,'VERIFIED',$8,now(),1,$7,'PROJECT')
  on conflict(project_id,fingerprint) do update set status='VERIFIED',verified_at=now(),success_count=ai_repair_memory.success_count+1,updated_at=now(),updated_by=excluded.created_by
  returning id`,[projectId,fingerprint,signature,oldText,newText,pagePath,uuid(userId)?userId:null,source]);
 return r.rows[0]?.id||null;
}
// Manual (human) test cases have no repair screen. Learning comes from the runs instead:
// a run where a manual case FAILS remembers that exact version; a later run where the case PASSES with
// changed lines → one verified learning (before → after). Passing without any change (flaky run, or the
// website itself was fixed) teaches nothing and just clears the memory. Saved credentials are never stored.
function manualLines(tc,secrets){
 const show=x=>typeof x==='string'?x:[x?.action,x?.target,x?.value].filter(v=>v!=null&&v!=='').join(' ');
 const steps=(Array.isArray(tc?.cypressSteps)&&tc.cypressSteps.length?tc.cypressSteps:tc?.steps||[]).map(show);
 const checks=(Array.isArray(tc?.cypressAssertions)&&tc.cypressAssertions.length?tc.cypressAssertions:tc?.expectedResults||[]).map(x=>'check: '+show(x));
 return [...steps,...checks].map(line=>{let t=clean(line,300);for(const [value,label] of secrets)if(value)t=t.split(value).join(label);return t;}).filter(Boolean);
}
async function learnFromManualRuns({session,summary,userId}){
 if(!db.isConfigured()||!uuid(session?.projectId))return 0;
 const secrets=[[session.credentials?.password,'<saved password>'],[session.credentials?.username,'<saved username>']].filter(([v])=>v&&String(v).length>=3).sort((a,b)=>String(b[0]).length-String(a[0]).length);
 const watch=session.manualFixWatch&&typeof session.manualFixWatch==='object'?session.manualFixWatch:{};
 const cases=new Map((session.testCases||[]).map(tc=>[String(tc.id||'').toUpperCase(),tc]));
 let learned=0;
 for(const test of summary?.tests||[]){
  const key=String(test.testCaseId||'').toUpperCase(),tc=cases.get(key);
  if(!tc||tc.canonicalIr||!/^human/i.test(String(tc.source||'')))continue; // AI cases learn through the repair screen
  const lines=manualLines(tc,secrets);
  if(test.pass!==true){watch[key]={lines,error:clean(test.err?.message||'failed',300).replace(/\d+/g,'#'),at:new Date().toISOString()};continue;}
  const before=watch[key];delete watch[key];
  if(!before)continue;
  const removed=before.lines.filter(l=>!lines.includes(l)),added=lines.filter(l=>!before.lines.includes(l));
  if(!removed.length&&!added.length)continue; // passed with the same lines: nothing was fixed in the test
  const visit=lines.map(l=>l.match(/visit\(\s*['"]([^'"]+)['"]/)?.[1]||(/^navigate (\/\S*)/.exec(l)||[])[1]).find(Boolean)||'/';
  try{
   await insertLearning({projectId:session.projectId,oldText:clean(removed.join('; ')||'(nothing removed)',400),newText:clean(added.join('; ')||'(nothing added)',400),
    pagePath:visit.startsWith('/')?clean(visit,250):'/',signature:crypto.createHash('sha256').update(key+'|'+before.error).digest('hex'),userId,source:'MANUAL_FIX_PASSED'});
   learned++;
  }catch(e){console.warn('[manual-learning] not saved:',e.message);}
 }
 session.manualFixWatch=watch;
 return learned;
}
const LOCATOR=/^[\[#.a-z][^\s;]*$/i;
function recommendation(row){
 const before=String(row.original_selector||'');
 const after=String(row.replacement_selector||'');
 // A learning from a repaired test (steps/checks changed), not a plain element-locator swap.
 if(!(LOCATOR.test(before)&&LOCATOR.test(after)))return {
  title:'Verified test fix',
  summary:'Before: '+before+' → After: '+after+'. The repaired test passed in the browser with this change.',
  pagePath:row.page_path,previousSteps:before,fixedSteps:after,reviewRequired:true,
 };
 return {
  title:'Use a verified element locator',
  summary:'An earlier execution confirmed an alternative element locator for this page. Review the proposed change before applying it.',
  pagePath:row.page_path,
  previousLocator:before,
  recommendedLocator:after,
  automationPatch:{language:'javascript',engine:'cypress',snippet:'cy.get('+JSON.stringify(after)+')',reviewRequired:true},
 };
}
// view: 'project' = this project's learnings (default); 'global' = learnings shared by any project.
async function suggestions(projectId,{pagePath,limit=20,view='project'}={}){
 if(!db.isConfigured()||!uuid(projectId))return [];
 const values=[projectId];let condition='';
 if(pagePath){values.push(clean(pagePath,250));condition='and m.page_path=$2';}
 const where=String(view).toLowerCase()==='global'?"m.scope='GLOBAL' and $1::uuid is not null":'m.project_id=$1';
 const r=await db.query(`select m.id,m.project_id,p.name as project_name,m.scope,m.failure_signature,m.original_selector,m.replacement_selector,m.page_path,m.verified_at,m.success_count,m.failure_count,
 m.created_at,m.updated_at,cu.display_name as created_by_name,uu.display_name as updated_by_name
 from ai_repair_memory m left join projects p on p.id=m.project_id left join users cu on cu.id=m.created_by left join users uu on uu.id=m.updated_by
 where ${where} and m.status='VERIFIED' ${condition} order by m.success_count desc,m.verified_at desc limit ${Math.min(50,Math.max(1,Number(limit)||20))}`,values);
 return r.rows;
}
async function recordReuse({projectId,memoryId,sessionId,runId,eventType,userId}){
 if(!db.isConfigured()||!uuid(projectId)||!uuid(memoryId)||!['SUGGESTED','APPLIED','SUCCEEDED','FAILED','REVOKED'].includes(eventType))throw Error('Invalid reuse event');
 return db.withTransaction(async client=>{
  const row=await client.query("select id,status from ai_repair_memory where id=$1 and project_id=$2 for update",[memoryId,projectId]);
  if(!row.rowCount)throw Error('Repair memory not found in project');
  if(row.rows[0].status==='REVOKED'&&eventType!=='REVOKED')throw Error('Revoked repairs cannot be reused');
  if(row.rows[0].status!=='VERIFIED'&&!['APPLIED','REVOKED'].includes(eventType))throw Error('Only verified repairs may be suggested or counted as reused');
  if(eventType==='SUCCEEDED')throw Error('Use the verified passing-run endpoint to record success');
  if(eventType==='APPLIED'&&!uuid(runId))throw Error('Applied repairs require a valid run ID');
  if(eventType==='FAILED'&&!uuid(runId))throw Error('Failed repairs require a valid run ID');
  if(eventType==='REVOKED')await client.query("update ai_repair_memory set status='REVOKED',updated_at=now() where id=$1",[memoryId]);
  if(eventType==='SUCCEEDED'||eventType==='FAILED'){
   if(!uuid(runId))throw Error('A completed run ID is required to record a repair outcome');
   const applied=await client.query("select 1 from ai_repair_reuse_events where memory_id=$1 and run_id=$2 and event_type='APPLIED'",[memoryId,runId]);
   if(!applied.rowCount)throw Error('Repair must be applied before recording an outcome');
   const run=await client.query('select id from test_runs where id=$1 and project_id=$2',[runId,projectId]);
   if(!run.rowCount)throw Error('Outcome run does not belong to this project');
  }
  const r=await client.query(`insert into ai_repair_reuse_events(memory_id,project_id,session_id,run_id,event_type,actor_id)
   values($1,$2,$3,$4,$5,$6) on conflict do nothing returning id`,
   [memoryId,projectId,sessionId||null,uuid(runId)?runId:null,eventType,uuid(userId)?userId:null]);
  if(r.rowCount&&(eventType==='SUCCEEDED'||eventType==='FAILED'))await client.query(`update ai_repair_memory set ${eventType==='SUCCEEDED'?'success_count':'failure_count'}=${eventType==='SUCCEEDED'?'success_count':'failure_count'}+1,last_used_at=now(),updated_at=now() where id=$1`,[memoryId]);
  return {recorded:!!r.rowCount};
 });
}
module.exports={normalize,isVerified,captureVerified,propose,setScope,verifyApplied,suggestions,recommendation,recordReuse,recordVerifiedRepair,planSteps,learnFromManualRuns,manualLines};
