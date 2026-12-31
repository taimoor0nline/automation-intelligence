(function(){
'use strict';
const $=id=>document.getElementById(id), esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={user:null,projects:[],projectId:'',context:null,tasks:[],deletedTasks:[],evidence:[],taskId:null,view:'overview'};
// Popups close on a click on their dark background. Selecting text inside a popup and letting go of the mouse outside
// it also "clicks" the background, so a background click counts only when the mouse was pressed on the background too.
// (Runs first, in the capture phase, for every popup on this page.)
let pressedOn=null;
document.addEventListener('mousedown',e=>{pressedOn=e.target;},true);
document.addEventListener('click',e=>{const t=e.target;if(t instanceof HTMLDialogElement&&pressedOn&&pressedOn!==t&&t.contains(pressedOn))e.stopPropagation();},true);
const token=()=>sessionStorage.getItem('aiTestPilotToken')||'';

const iconPaths={
 scan:'<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M8 10V9a1 1 0 0 1 1-1h1M14 8h1a1 1 0 0 1 1 1v1M16 14v1a1 1 0 0 1-1 1h-1M10 16H9a1 1 0 0 1-1-1v-1"/>',
 folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3z"/><path d="M3 10h18"/>',
 play:'<path d="m8 5 11 7-11 7z"/>',
 link:'<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/>',
 eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
 edit:'<path d="m16 4 4 4M4 20l4-.7L20 7a2 2 0 0 0-3-3L5 16z"/>',
 restore:'<path d="M3 11a9 9 0 1 1 2 6"/><path d="M3 4v7h7"/>',
 remove:'<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7M10 11v5m4-5v5"/>',
 video:'<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
 image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 16-6-6L5 21"/>',
 download:'<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
 pause:'<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
 userPlus:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
 assign:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M12 11v5M9.5 13.5h5"/>',
 report:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
 accept:'<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/>',
 reject:'<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
 ai:'<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
 sync:'<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>',
 copy:'<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
 zap:'<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
 globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
 home:'<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10M10 20v-6h4v6"/>'
};
// Shared table rules (same on every tab): long text (URLs, paths, names) wraps onto at most 2 lines with the full
// text on hover, so a table never grows wider than the screen; database codes are shown as words (PRODUCTION → Production).
function longText(v){const x=String(v??'').trim();return x?'<span class="tn-long" title="'+esc(x)+'">'+esc(x)+'</span>':'—';}
function codeLabel(v){return v?String(v).toLowerCase().replace(/_/g,' ').replace(/^./,c=>c.toUpperCase()):'—';}
// The 🗑 delete icon is always red (tn-icon-danger), everywhere in TestNexus.
function actionIcon(name,attributes,label){
 return '<button type="button" class="tn-icon-action'+(name==='remove'?' tn-icon-danger':'')+'" '+attributes+' aria-label="'+esc(label)+'" title="'+esc(label)+'"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+(iconPaths[name]||iconPaths.eye)+'</svg></button>';
}


function actionLink(name,href,label){
 return '<a class="tn-icon-action" href="'+esc(href)+'" aria-label="'+esc(label)+'" title="'+esc(label)+'"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+(iconPaths[name]||iconPaths.eye)+'</svg></a>';
}
// "View details" eye icon for the projects list, same style as the edit and run icons next to it.
function viewDetailsLink(project){
 return actionLink('eye',projectRoute(project.id),'View details: '+project.name);
}
// One row of the projects list. Clicking the row opens the project (same as View details).
function projectRow(p){
 const passed=Number(p.passed_total||0),failed=Number(p.failed_total||0),total=passed+failed;
 const rate=total?Math.round(100*passed/total):null;
 const rateHtml=rate===null?'<span class="tn-muted">No runs</span>':'<span class="tn-rate '+(rate>=90?'is-good':rate>=70?'is-warn':'is-bad')+'">'+rate+'%</span>';
 const manager=p.manager_name?'<span class="tn-row-person"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(p.manager_name))+'</span>'+esc(p.manager_name)+roleTag(p.manager_name)+'</span>':'<span class="tn-muted">—</span>';
 const envs=Number(p.environment_count||0);
 return '<tr class="tn-row-link" data-href="'+esc(projectRoute(p.id))+'"><td>'+display(p.reference_no)+'</td><td><strong>'+esc(p.name)+'</strong><div class="tn-muted">'+esc(p.description||'')+'</div></td>'
  +'<td>'+manager+'</td><td data-sort="'+envs+'">'+(envs?envs+' active':'<span class="tn-muted">None</span>')+'</td>'
  +'<td data-sort="'+esc(p.last_run_at||'')+'">'+(p.last_run_at?date(p.last_run_at):'<span class="tn-muted">Never</span>')+'</td>'
  +'<td data-sort="'+(rate===null?-1:rate)+'">'+rateHtml+'</td>'
  +createdCell(p.created_by_name,p.created_at)+updatedCell(p.updated_by_name,p.updated_at,p.created_by_name,p.created_at)
  +'<td><span class="tn-icon-actions">'+viewDetailsLink(p)+actionIcon('edit','data-edit-project="'+esc(p.id)+'"','Edit project '+p.name)+actionIcon('play','data-start-project="'+esc(p.id)+'"','Start testing project '+p.name)+'</span></td></tr>';
}
function projectRoute(projectId,section='details'){
 return '/workspace.html?projectId='+encodeURIComponent(projectId)+'#'+section;
}

function notice(message,type='danger'){const el=$('notice');el.className='alert alert-'+type;el.textContent=message;el.scrollIntoView({block:'nearest'});}
function clearNotice(){$('notice').className='alert alert-warning d-none';$('notice').textContent='';}
async function api(url,options={}){
 const headers={...options.headers};
 if(token())headers.Authorization='Bearer '+token();
 if(options.body && !headers['Content-Type'])headers['Content-Type']='application/json';
 const r=await fetch(url,{...options,headers});const d=await r.json().catch(()=>({}));
 if(!r.ok)throw Error(d.reply||'Request failed ('+r.status+')');
 return d;
}
async function loadTaskLinks(id){const box=$('drawerTestLinks');box.textContent='Loading linked cases…';try{const d=await api('/api/work-items/'+encodeURIComponent(id)+'/test-links');if(state.taskId!==id)return;const canEdit=['PROJECT_MANAGER','QA'].includes(state.taskRole);box.innerHTML=d.links.length?d.links.map(x=>'<div class="tn-sub tn-row"><span><strong>'+esc(x.external_case_id)+'</strong><span class="tn-muted d-block">Session '+esc(x.session_id)+'</span></span><span class="tn-icon-actions">'+actionIcon('remove','data-unlink-test="'+esc(x.id)+'"','Unlink case '+x.external_case_id)+'</span></div>').join(''):'<p class="tn-muted">No reusable test cases linked. Use the form below to add one.</p>'; }catch(err){box.textContent='Unable to load linked cases: '+err.message;}}
function formPayload(form){return Object.fromEntries(new FormData(form).entries());}
function date(v){return v?new Date(v).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'—';}
// Long web addresses in tables: site + path, cut with … (the full address is in the hover text and in Details).
function shortUrl(u,max=70){const v=String(u||'');if(v.length<=max)return v;let t=v;try{const x=new URL(v);t=x.host+(x.pathname==='/'?'':x.pathname);}catch{}return t.length>max?t.slice(0,max-1)+'…':t;}
const urlCell=(u,tag='strong')=>'<'+tag+' class="tn-url" title="'+esc(u)+'">'+esc(shortUrl(u))+'</'+tag+'>';
function dateTime(v){return v?new Date(v).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}):'—';}
function display(v){return v?esc(v):'<span class="tn-muted">Not set</span>';}
// Priority badge — same colours everywhere: Critical red, High orange, Medium blue, Low green.
// Audit tab: readable event name and a short summary of what changed (from the event's stored metadata).
function auditLabel(type){const t=String(type||'').toLowerCase().replaceAll('_',' ');return t.charAt(0).toUpperCase()+t.slice(1);}
function auditDetails(e){
 const m=e.metadata||{},role=r=>String(r||'').replaceAll('_',' ').toLowerCase();
 switch(e.event_type){
  case 'MEMBER_ADDED':return (m.memberName||'User')+' added as '+role(m.projectRole);
  case 'MEMBER_ROLE_CHANGED':return (m.memberName||'User')+': '+(m.previousRole?role(m.previousRole)+' → ':'')+role(m.projectRole);
  case 'ASSIGNMENT_RULES_UPDATED':return (m.changes||[]).map(c=>c.kind+': '+c.fromRole+' → '+c.toRole).join(' · ');
  case 'MEMBER_REMOVED':return (m.memberName||'User')+' removed'+(m.previousRole?' (was '+role(m.previousRole)+')':'');
  case 'TEAM_ATTACHED':return 'Team '+(m.teamName||'')+' attached';
  case 'TEAM_CREATED':return 'Team '+(m.teamName||'')+' created';
  case 'TEAM_RENAMED':return 'Team '+(m.oldName||'')+' renamed to '+(m.teamName||'');
  case 'TEAM_DELETED':return 'Team '+(m.teamName||'')+' deleted';
  case 'MEMBER_TEAM_CHANGED':return (m.memberName||'Member')+(m.teamName?' moved to team '+m.teamName:' removed from team');
  case 'TEAM_DETACHED':return 'Team '+(m.teamName||'')+' detached';
  case 'TEAM_MEMBER_ADDED':return (m.memberName||'User')+' added to team '+(m.teamName||'');
  case 'TEAM_MEMBER_REMOVED':return (m.memberName||'User')+' removed from team '+(m.teamName||'');
  case 'TEST_CASES_SAVED':return (m.caseCount??'')+' test case(s) saved';
  case 'TEST_CASE_REVIEWED':return (m.caseId||'Case')+(m.status?' · '+role(m.status):'');
  case 'TEST_RUN_COMPLETED':return 'Run #'+(m.runNumber??'')+' · '+(m.passed??0)+' passed, '+(m.failed??0)+' failed';
  case 'ENVIRONMENT_CREATED':return m.name||'';
  case 'ENVIRONMENT_UPDATED':case 'ENVIRONMENT_DISABLED':return m.oldName&&m.newName&&m.oldName!==m.newName?m.oldName+' → '+m.newName:(m.newName||m.oldName||'');
  case 'STORY_CREATED':return m.referenceNo||'';
  case 'LEARNING_SCOPE_CHANGED':return m.scope==='GLOBAL'?'Learning made global':'Learning made local';
  case 'DOCUMENT_UPLOADED':case 'DOCUMENT_DELETED':return (m.filename||'File')+(m.category?' · '+(DOC_CATEGORIES[m.category]||m.category):'');
  case 'STORY_DELETED':return (m.referenceNo?m.referenceNo+' · ':'')+(m.title||'');
  default:return '';
 }
}
// Confirmation popup for destructive actions (shared component in confirm-dialog.js).
function confirmDanger(options){return window.TestNexusConfirm(options);}
const nameFrom=(el,prefix)=>String(el.getAttribute('aria-label')||'').replace(prefix,'').trim();
async function deleteDocument(id){
 const doc=state.context?.documents.find(x=>String(x.id)===String(id));if(!doc)return;
 const ok=await confirmDanger({title:'Delete attachment?',message:'Do you want to delete "'+doc.filename+'"?',note:'Category: '+(DOC_CATEGORIES[String(doc.category||'OTHER').toUpperCase()]||doc.category)+'. The file is removed from this project. This cannot be undone.',confirmLabel:'Delete file'});
 if(!ok)return;
 await api('/api/projects/'+encodeURIComponent(requireProject())+'/documents/'+encodeURIComponent(id),{method:'DELETE'});
 await loadWorkspace();notice('"'+doc.filename+'" deleted.','success');
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-delete-doc]');if(b)deleteDocument(b.dataset.deleteDoc).catch(err=>notice(err.message));});
async function deleteStory(id){
 const story=state.context?.stories.find(x=>String(x.id)===String(id));if(!story)return;
 const name=(story.reference_no?story.reference_no+' · ':'')+story.title;
 const ok=await confirmDanger({title:'Delete this story?',message:'Do you want to delete "'+name+'"?',note:'Its test cases and run history are kept, but they will no longer be linked to this story. This cannot be undone.',confirmLabel:'Delete story'});
 if(!ok)return;
 await api('/api/projects/'+encodeURIComponent(requireProject())+'/stories/'+encodeURIComponent(id),{method:'DELETE'});
 storyPicker.stats=null;
 await loadWorkspace();show('stories','none');notice('Story "'+name+'" deleted.','success');
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-delete-story]');if(b)deleteStory(b.dataset.deleteStory).catch(err=>notice(err.message));});
// Document category label (same list as the upload picker and the server).
const DOC_CATEGORIES={REQUIREMENTS:'Requirements',USER_STORIES:'User stories',UI_DESIGN:'UI design',API_SPEC:'API specification',TEST_PLAN:'Test plan',TEST_DATA:'Test data',REPORT:'Reports & evidence',OTHER:'Other'};
function categoryTag(c){const k=String(c||'OTHER').toUpperCase();return '<span class="tn-doc-cat cat-'+esc(k.toLowerCase())+'">'+esc(DOC_CATEGORIES[k]||k.replaceAll('_',' '))+'</span>';}
// "+ Create" for tasks and projects opens the create form in a popup (same as stories and environments).
function openCreatePopup(href){
 const url=new URL(href,location.origin);
 if(url.pathname==='/task-create.html'&&state.projectId)url.searchParams.set('projectId',state.projectId);
 url.searchParams.set('embed','1');
 $('createFrame').src=url.pathname+url.search;
 $('createDialog').dataset.openedAt=Date.now();$('createDialog').style.height='';$('createDialog').showModal();
}
document.addEventListener('click',e=>{
 const a=e.target.closest('a[href^="/task-create.html"],a[href^="/project-create.html"]');
 if(!a||e.ctrlKey||e.metaKey||e.shiftKey)return;
 e.preventDefault();openCreatePopup(a.getAttribute('href'));
});
// The popup fits the form when it opens, then keeps its size: longer content scrolls inside it.
window.addEventListener('message',e=>{if(e.origin===location.origin&&e.data?.type==='tn-popup-size'){const d=$('createDialog');if(Date.now()-Number(d.dataset.openedAt||0)<2500)d.style.height=Math.min(e.data.height+4,innerHeight-32)+'px';}});
window.addEventListener('message',async e=>{
 if(e.origin!==location.origin||e.data?.type!=='tn-popup-done')return;
 $('createDialog').close();$('createFrame').src='about:blank';
 if(!e.data.changed)return;
 try{
  if(e.data.kind==='project'&&e.data.projectId){window.location.href=projectRoute(e.data.projectId,'details');return;}
  await loadWorkspace();notice('Task created.','success');
 }catch(err){notice(err.message);}
});
// Home: summary across all accessible projects + one card per project (data from /api/projects).
function greeting(){
 const h=new Date().getHours(),first=String(state.user?.name||state.user?.display_name||'').split(/\s+/)[0];
 return (h<12?'Good morning':h<17?'Good afternoon':'Good evening')+(first?', '+first:'');
}
function projectHealth(p){
 const passed=Number(p.passed_total||0),failed=Number(p.failed_total||0),total=passed+failed,rate=total?Math.round(passed/total*100):null;
 if(!Number(p.environment_count||0))return {rate,cls:'setup',label:'Setup needed',hint:'Add an environment to start testing'};
 if(rate===null)return {rate,cls:'new',label:'Not tested yet',hint:'No test runs recorded'};
 if(rate>=90)return {rate,cls:'ok',label:'Healthy',hint:failed?failed+' failed test(s)':'All recorded tests passed'};
 if(rate>=70)return {rate,cls:'warn',label:'Watch',hint:failed+' failed test(s)'};
 return {rate,cls:'bad',label:'Needs attention',hint:failed+' failed test(s)'};
}
function renderHome(){
 if(state.view==='overview'&&$('pageTitle'))$('pageTitle').textContent=greeting();
 const list=state.projects||[];
 const passed=list.reduce((n,p)=>n+Number(p.passed_total||0),0),failed=list.reduce((n,p)=>n+Number(p.failed_total||0),0),total=passed+failed,rate=total?Math.round(passed/total*100):null;
 const lastRun=list.filter(p=>p.last_run_at).sort((a,b)=>new Date(b.last_run_at)-new Date(a.last_run_at))[0];
 const attention=list.filter(p=>['bad','warn','setup'].includes(projectHealth(p).cls)).length;
 const svg=p=>'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">'+p+'</svg>';
 const kpi=(icon,tone,label,value,extra='')=>'<div class="tn-kpi"><span class="tn-kpi-label"><span class="tn-kpi-icon tn-kpi-'+tone+'" aria-hidden="true">'+icon+'</span>'+label+'</span><b>'+value+'</b>'+extra+'</div>';
 $('homeKpis').innerHTML=
  kpi(svg('<path d="M3 7h6l2 2h10v10H3z"/>'),'blue','Projects',list.length,attention?'<div class="tn-kpi-sub">'+attention+' need attention</div>':'<div class="tn-kpi-sub">All on track</div>')+
  kpi(svg('<path d="M20 6 9 17l-5-5"/>'),rate===null?'slate':rate>=90?'green':rate>=70?'amber':'orange','Overall pass rate',rate===null?'—':rate+'%',rate===null?'':'<div class="tn-mini-bar"><span style="width:'+rate+'%"></span></div>')+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),'green','Tests passed',passed)+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>'),failed?'orange':'slate','Tests failed',failed)+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),'violet','Last run',lastRun?esc(date(lastRun.last_run_at)):'—',lastRun?'<div class="tn-kpi-sub">'+esc(lastRun.name)+'</div>':'');
 $('homeProjectsCount').textContent=list.length;
 // Search filters the cards by name, reference or manager; without a search the 9 most recently active show.
 const q=($('homeSearch')?.value||'').trim().toLowerCase();
 const matches=[...list].filter(p=>!q||[p.name,p.reference_no,p.manager_name,p.description].join(' ').toLowerCase().includes(q));
 const ordered=matches.sort((a,b)=>new Date(b.last_run_at||b.updated_at||b.created_at)-new Date(a.last_run_at||a.updated_at||a.created_at)).slice(0,q?60:9);
 $('homeProjects').innerHTML=ordered.map(p=>{
  const h=projectHealth(p),envs=Number(p.environment_count||0);
  return '<article class="tn-home-card">'
   +'<div class="tn-home-card-top"><div class="tn-home-title"><span class="tn-home-ref">'+esc(p.reference_no||'Project')+'</span><h3>'+esc(p.name)+'</h3></div><span class="tn-health '+h.cls+'" title="'+esc(h.hint)+'">'+h.label+'</span></div>'
   +(p.description?'<p class="tn-home-desc">'+esc(p.description)+'</p>':'<p class="tn-home-desc tn-muted">No description yet.</p>')
   +'<div class="tn-home-rate"><div class="tn-home-rate-row"><span>Pass rate</span><b>'+(h.rate===null?'—':h.rate+'%')+'</b></div><div class="tn-mini-bar'+(h.rate===null?' empty':'')+'"><span style="width:'+(h.rate||0)+'%"></span></div><div class="tn-home-hint">'+esc(h.hint)+'</div></div>'
   +'<div class="tn-home-meta">'
    +(p.manager_name?'<span class="tn-row-person tn-person-sm"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(p.manager_name))+'</span>'+esc(p.manager_name)+roleTag(p.manager_name)+'</span>':'<span class="tn-muted">No manager</span>')
    +'<span>'+(p.last_run_at?'Last run '+esc(date(p.last_run_at)):'Never run')+'</span>'
    +'<span>'+envs+' environment'+(envs===1?'':'s')+'</span>'
   +'</div>'
   +'<div class="tn-home-actions"><a class="btn btn-outline-primary tn-btn" href="'+esc(projectRoute(p.id))+'">Open project</a><button type="button" class="btn btn-primary tn-btn" data-start-project="'+esc(p.id)+'">▶ Start testing</button></div>'
  +'</article>';
 }).join('')||'<div class="tn-card tn-empty tn-home-empty">'+(q?'No projects match “'+esc(q)+'”.':'No projects yet. Create your first project from Projects.')+'</div>';
}
document.addEventListener('input',e=>{if(e.target.id==='homeSearch')renderHome();});
// User management (managers): all sign-in accounts. Opened from the profile menu.
const PLATFORM_ROLES={ADMIN:'Admin',MANAGER:'Project manager',QA:'Tester / QA',DEV:'Developer'};
// Change role popup (Admin only): Admin runs the whole portal; Project manager, QA and Developer work in their projects.
function openUserRole(id){
 const u=(state.users||[]).find(x=>String(x.id)===String(id));if(!u)return;
 const form=$('userRoleForm');form.dataset.userId=u.id;$('userRoleName').textContent=u.displayName||u.email;
 form.elements.role.value=u.role;$('userRoleError').textContent='';
 bootstrap.Modal.getOrCreateInstance($('userRoleModal')).show();
}
document.addEventListener('submit',async e=>{
 if(e.target.id!=='userRoleForm')return;e.preventDefault();
 const form=e.target,u=(state.users||[]).find(x=>String(x.id)===String(form.dataset.userId)),role=form.elements.role.value;
 if(!u)return;
 if(role===u.role){bootstrap.Modal.getOrCreateInstance($('userRoleModal')).hide();return;}
 try{await api('/api/users/'+encodeURIComponent(u.id)+'/role',{method:'PATCH',body:JSON.stringify({role})});bootstrap.Modal.getOrCreateInstance($('userRoleModal')).hide();notice((u.displayName||u.email)+' is now '+(PLATFORM_ROLES[role]||role)+'.','success');await loadUsers();}
 catch(err){$('userRoleError').textContent=err.message;}
});
async function loadUsers(){
 const d=await api('/api/users');state.users=d.users||[];renderUsers();
}
// Active · All · Inactive. Accounts are deactivated, never deleted, so their name stays on runs, tasks and the Audit.
function renderUsers(){
 const all=state.users||[],f=state.userFilter||'active',inactive=all.filter(u=>!u.isActive),me=String(state.user?.sub||state.user?.id||'');
 $('userCountActive').textContent=all.length-inactive.length;$('userCountAll').textContent=all.length;$('userCountInactive').textContent=inactive.length;
 for(const b of document.querySelectorAll('[data-user-filter]'))b.setAttribute('aria-checked',String(b.dataset.userFilter===f));
 const list=f==='all'?all:f==='inactive'?inactive:all.filter(u=>u.isActive);
 $('usersBody').innerHTML=list.map(u=>'<tr><td><span class="tn-row-person tn-person-sm"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(u.displayName||u.email))+'</span><span><strong>'+esc(u.displayName)+'</strong><span class="tn-member-email">'+esc(u.email)+'</span></span></span></td><td><span class="tn-role-chip role-'+esc(u.role==='DEV'?'DEVELOPER':u.role==='MANAGER'?'PROJECT_MANAGER':u.role)+'">'+esc(PLATFORM_ROLES[u.role]||u.role)+'</span></td><td>'+(u.isActive?'<span class="tn-result pass">Active</span>':'<span class="tn-result fail">Inactive</span>')+'</td>'
  +createdCell(u.createdByName,u.createdAt)+updatedCell(u.updatedByName,u.updatedAt,u.createdByName,u.createdAt)
  +'<td><span class="tn-icon-actions">'+(String(u.id)===me?'<span class="tn-muted small">You</span>':actionIcon('edit','data-user-role="'+esc(u.id)+'"','Change role of '+(u.displayName||u.email))+(u.isActive?actionIcon('pause','data-user-status="deactivate" data-user-id="'+esc(u.id)+'"','Deactivate '+(u.displayName||u.email)):actionIcon('restore','data-user-status="activate" data-user-id="'+esc(u.id)+'"','Activate '+(u.displayName||u.email))))+'</span></td></tr>').join('')
  ||'<tr><td colspan="6" class="tn-empty">'+(f==='inactive'?'No inactive users.':'No users.')+'</td></tr>';
}
document.addEventListener('click',async e=>{
 const f=e.target.closest('[data-user-filter]');if(f){state.userFilter=f.dataset.userFilter;renderUsers();return;}
 const r=e.target.closest('[data-user-role]');if(r){openUserRole(r.dataset.userRole);return;}
 const b=e.target.closest('[data-user-status]');if(!b)return;
 const u=(state.users||[]).find(x=>String(x.id)===String(b.dataset.userId));if(!u)return;
 const activate=b.dataset.userStatus==='activate',name=u.displayName||u.email;
 if(!await confirmDanger({title:(activate?'Activate ':'Deactivate ')+name+'?',message:activate?name+' can sign in again and can be added to teams and projects.':name+' can no longer sign in and is signed out at once. Their name stays on runs, tasks and the Audit. They are not offered when adding people to teams or projects.',confirmLabel:activate?'Activate':'Deactivate',tone:'warning'}))return;
 try{await api('/api/users/'+encodeURIComponent(u.id)+'/status',{method:'PATCH',body:JSON.stringify({active:activate})});notice((activate?'Activated ':'Deactivated ')+name+'.','success');await loadUsers();}catch(err){notice(err.message);}
});
// ---- Project → APIs: the REST APIs and endpoints that API testing uses (set up once here; the API testing page only picks and runs) ----
// APIs tab: a table of APIs (👁 Endpoints · ✏ Edit · ↻ Import again · 🗑 Delete) and one small popup to add / edit an API.
// API page (like Run details): the endpoints of one API in a table (search, paging) with Import from Swagger and + Add endpoint;
// small popups to add / edit an endpoint and to import. Passwords, tokens and keys are never saved: they are typed when running.
let apiList=[],apiPageTarget=null,apiOps=[];
const API_LOGIN={NONE:'No login',BEARER:'Bearer token',BASIC:'User name and password',API_KEY_HEADER:'API key'};
const apiCanEdit=()=>['PROJECT_MANAGER','QA'].includes(state.context?.projectRole);
const apiLoginText=t=>(API_LOGIN[t.auth_type]||t.auth_type||'No login')+(t.auth_type==='API_KEY_HEADER'&&t.auth_config?.headerName?' ('+t.auth_config.headerName+')':'');
const apiSourceText=t=>{const n=Number(t.operation_count||0),sw=Number(t.openapi_count||0);return sw&&n-sw?'Swagger + Manual':sw||(!n&&t.discovery_mode==='OPENAPI')?'Swagger':'Manual';};
const apiModeVal=()=>document.querySelector('input[name="apiMode"]:checked')?.value||'OPENAPI';
async function loadApis(){
 const d=await api('/api/projects/'+encodeURIComponent(state.projectId)+'/rest-targets');
 apiList=d.targets||[];
 const canEdit=apiCanEdit();
 $('apiCount').textContent=apiList.length;
 $('apiCreate').hidden=!canEdit;
 $('apiRows').innerHTML=apiList.map(t=>{
  const n=Number(t.operation_count||0);
  const actions=actionIcon('eye','data-api-open="'+esc(t.id)+'"','Endpoints of '+t.name)
   +(canEdit?actionIcon('edit','data-api-edit="'+esc(t.id)+'"','Edit API '+t.name):'')
   +(canEdit&&t.specification_url?actionIcon('sync','data-api-sync="'+esc(t.id)+'"','Import the endpoints of '+t.name+' again from Swagger'):'')
   +(canEdit?actionIcon('remove','data-api-remove="'+esc(t.id)+'"','Delete API '+t.name):'');
  return '<tr><td><strong>'+esc(t.name)+'</strong></td><td class="tn-api-path">'+esc(t.base_url||'')+'</td>'
   +'<td data-sort="'+n+'">'+n+(n===1?' endpoint':' endpoints')+'</td><td>'+esc(apiLoginText(t))+'</td><td>'+apiSourceText(t)+'</td>'
   +createdCell(t.created_by_name,t.created_at)+updatedCell(t.created_by_name,t.updated_at,t.created_by_name,t.created_at)
   +'<td><span class="tn-icon-actions">'+actions+'</span></td></tr>';
 }).join('')||'<tr><td colspan="8" class="tn-empty">No API added yet.'+(canEdit?' Use + Add API.':'')+'</td></tr>';
}
// ---- Add / edit API popup: name, Swagger or Manual, Swagger link or base URL, login ----
function apiFormError(m,warn){const el=$('apiFormError');el.textContent=m||'';el.classList.toggle('d-none',!m);el.classList.toggle('alert-danger',!warn);el.classList.toggle('alert-warning',!!warn);}
// Same website added twice (e.g. once by hand, once from Swagger): warn before a second API is made.
// Matches the same Swagger link, or the same address (a Swagger link on the same site as an existing API counts too).
let apiDupOkKey='';
// Changing the name, mode or address after the warning asks again.
document.addEventListener('input',e=>{if(apiDupOkKey&&e.target.closest?.('#apiEditForm')){apiDupOkKey='';apiFormError('');$('apiSave').textContent='Save';}});
function apiAddrKey(u){try{const x=new URL(u);return (x.origin+x.pathname).replace(/\/+$/,'').toLowerCase();}catch{return '';}}
function apiOrigin(u){try{return new URL(u).origin.toLowerCase();}catch{return '';}}
function apiDuplicate(mode,baseUrl,spec){const b=apiAddrKey(baseUrl),s=apiAddrKey(spec),so=apiOrigin(spec);
 return apiList.find(x=>(mode==='OPENAPI'&&s&&(apiAddrKey(x.specification_url)===s||apiOrigin(x.base_url)===so))||(mode==='MANUAL'&&b&&apiAddrKey(x.base_url)===b))||null;}
// Manual API: Base URL starts as the project's website address (default environment), changed only if the API is elsewhere.
// Swagger: empty, so the address in the Swagger file is used.
function apiEnvAddress(){const envs=(state.context?.environments||[]).filter(e=>e.is_active!==false),env=envs.find(e=>e.is_default)||envs[0];
 try{return new URL(env?.base_url||state.context?.project?.target_url||'').origin;}catch{return '';}}
function syncApiForm(){
 const edit=Boolean($('apiId').value),swagger=apiModeVal()==='OPENAPI',base=$('apiBaseUrl');
 if(!edit){const env=apiEnvAddress();if(!swagger&&!base.value.trim()&&env){base.value=env;base.dataset.fromEnv='1';}else if(swagger&&base.dataset.fromEnv==='1'&&base.value.trim()===env){base.value='';}if(base.value.trim()!==env)delete base.dataset.fromEnv;}
 $('apiSpecField').hidden=!swagger||edit;
 $('apiBaseLabel').textContent=swagger&&!edit?'Base URL':'Base URL *';
 $('apiBaseHint').textContent=swagger?'Empty = the address in the Swagger file.':'From the project environment. Change it if the API is on another address.';
 $('apiBaseHint').hidden=edit||(!swagger&&base.dataset.fromEnv!=='1');
 $('apiKeyField').hidden=$('apiAuthType').value!=='API_KEY_HEADER';
}
document.addEventListener('change',e=>{if(e.target.name==='apiMode'||e.target.id==='apiAuthType')syncApiForm();});
function openApiModal(t){
 $('apiEditForm').reset();apiFormError('');apiDupOkKey='';$('apiSave').textContent='Save';
 $('apiId').value=t?.id||'';
 $('apiModalTitle').textContent=t?'Edit API':'Add API';
 $('apiName').value=t?.name||'';
 for(const r of document.querySelectorAll('input[name="apiMode"]')){r.checked=r.value===(t?.discovery_mode||'OPENAPI');r.disabled=Boolean(t);}
 $('apiSpecUrl').value=t?.specification_url||'';
 $('apiBaseUrl').value=t?.base_url||'';delete $('apiBaseUrl').dataset.fromEnv;
 $('apiAuthType').value=t?.auth_type||'NONE';
 $('apiKeyHeader').value=t?.auth_config?.headerName||'X-API-Key';
 syncApiForm();
 bootstrap.Modal.getOrCreateInstance($('apiModal')).show();
}
document.addEventListener('submit',async e=>{
 if(e.target.id!=='apiEditForm')return;e.preventDefault();apiFormError('');
 const project=requireProject(),id=$('apiId').value,btn=$('apiSave');
 const mode=apiModeVal(),name=$('apiName').value.trim(),baseUrl=$('apiBaseUrl').value.trim(),spec=$('apiSpecUrl').value.trim(),authType=$('apiAuthType').value;
 const authConfig=authType==='API_KEY_HEADER'?{headerName:$('apiKeyHeader').value.trim()}:{};
 if(!name&&(id||mode==='MANUAL')){apiFormError('Enter the API name.');return;}
 if(!id&&mode==='OPENAPI'&&!spec){apiFormError('Enter the Swagger link.');return;}
 if((id||mode==='MANUAL')&&!baseUrl){apiFormError('Enter the base URL, e.g. https://api.example.com');return;}
 if(authType==='API_KEY_HEADER'&&!authConfig.headerName){apiFormError('Enter the API key header, e.g. X-API-Key');return;}
 if(!id){const dup=apiDuplicate(mode,baseUrl,spec),key=mode+'|'+(mode==='OPENAPI'?spec:baseUrl);
  if(dup&&apiDupOkKey!==key){apiDupOkKey=key;apiFormError('"'+(dup.name||'An API')+'" already uses '+(dup.base_url||dup.specification_url)+'. To add more endpoints, open it and use Import from Swagger or + Add endpoint. Click Add anyway only if this is a different API.',true);btn.textContent='Add anyway';return;}}
 btn.disabled=true;btn.textContent=!id&&mode==='OPENAPI'?'Importing…':'Saving…';
 try{
  if(id){await api('/api/rest-targets/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({name,baseUrl,authType,authConfig})});await loadApis();bootstrap.Modal.getOrCreateInstance($('apiModal')).hide();
   if(apiActiveView()==='api'&&String(state.apiId)===String(id))await loadApiPage();notice('API saved.','success');return;}
  const d=await api('/api/projects/'+encodeURIComponent(project)+'/rest-targets',{method:'POST',body:JSON.stringify({discoveryMode:mode,name,specificationUrl:spec,baseUrl,authType,authConfig})});
  bootstrap.Modal.getOrCreateInstance($('apiModal')).hide();
  // A new API opens its endpoints page: Swagger shows what was imported, Manual is ready for + Add endpoint.
  state.apiId=d.target?.id||'';show('api');
  notice(d.imported?'API saved: '+d.imported.operationCount+' endpoint'+(d.imported.operationCount===1?'':'s')+' imported from Swagger.':'API saved. Now add its endpoints with + Add endpoint.','success');
 }catch(err){apiFormError(err.message);}finally{btn.disabled=false;btn.textContent='Save';}
});
// ---- API page: the endpoints of one API ----
function apiActiveView(){return document.querySelector('.tn-view.active')?.id?.replace(/^view-/,'')||'';}
async function loadApiPage(){
 if(!state.apiId){show('apis','replace');return;}
 $('apiOpsRows').innerHTML='<tr><td colspan="5" class="tn-empty">Loading endpoints…</td></tr>';
 if(!apiList.some(x=>String(x.id)===String(state.apiId)))await loadApis();
 const t=apiList.find(x=>String(x.id)===String(state.apiId));
 if(!t){notice('This API is no longer in the project.');show('apis','replace');return;}
 apiPageTarget=t;
 const project=state.context?.project||{},canEdit=apiCanEdit();
 $('apiPageTitle').textContent=t.name;
 $('apiPageMeta').textContent=[t.base_url,apiSourceText(t),apiLoginText(t)].filter(Boolean).join(' · ');
 $('apiImport').hidden=!canEdit;$('apiOpCreate').hidden=!canEdit;
 // breadcrumb: Projects › project › APIs › API name
 $('breadcrumb').innerHTML='<a href="/workspace.html#projects">Projects</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'details'))+'">'+esc(project.name||'Project')+'</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'apis'))+'">APIs</a><span aria-hidden="true">›</span><span aria-current="page">'+esc(t.name)+'</span>';
 apiOps=(await api('/api/rest-targets/'+encodeURIComponent(t.id)+'/operations')).operations||[];
 renderApiOps();
}
function renderApiOps(){
 const canEdit=apiCanEdit();
 $('apiOpsCount').textContent=apiOps.length;
 $('apiOpsRows').innerHTML=apiOps.map(o=>'<tr><td data-sort="'+esc(o.method)+'"><span class="tn-api-method">'+esc(o.method)+'</span></td><td class="tn-api-path">'+esc(o.path)+'</td><td>'+esc(o.summary||'')+'</td><td>'+(o.source==='OPENAPI'?'Swagger':'Manual')+'</td>'
  +'<td><span class="tn-icon-actions">'+(canEdit?actionIcon('edit','data-op-edit="'+esc(o.id)+'"','Edit '+o.method+' '+o.path)+actionIcon('remove','data-op-remove="'+esc(o.id)+'"','Remove '+o.method+' '+o.path):'')+'</span></td></tr>').join('')
  ||'<tr><td colspan="5" class="tn-empty">No endpoints yet.'+(canEdit?' Use Import from Swagger or + Add endpoint.':'')+'</td></tr>';
}
// ---- Add / edit endpoint popup (an edit keeps the method and path: they are the endpoint's key) ----
function apiOpError(m){const el=$('apiOpError');el.textContent=m||'';el.classList.toggle('d-none',!m);}
const paramsOf=(o,where)=>{const out={};for(const p of o?.parameters||[])if(p.in===where&&p.name)out[p.name]=p.example??'';return Object.keys(out).length?JSON.stringify(out):'';};
function openApiOpModal(o){
 $('apiOpForm').reset();apiOpError('');
 const swagger=o?.source==='OPENAPI';
 $('apiOpId').value=o?.id||'';
 $('apiOpTitle').textContent=o?'Edit endpoint':'Add endpoint';
 $('apiOpMethod').value=o?.method||'GET';$('apiOpPath').value=o?.path||'';
 $('apiOpMethod').disabled=$('apiOpPath').disabled=Boolean(o);
 $('apiOpSummary').value=o?.summary||'';
 $('apiOpQuery').value=paramsOf(o,'query');$('apiOpPathParams').value=paramsOf(o,'path');$('apiOpHeaders').value=paramsOf(o,'header');
 $('apiOpBody').value=o&&o.request_example!=null?JSON.stringify(o.request_example,null,1):'';
 for(const id of ['apiOpQuery','apiOpPathParams','apiOpHeaders','apiOpBody'])$(id).disabled=swagger;
 $('apiOpSwaggerNote').hidden=!swagger;
 $('apiOpMore').open=Boolean(o&&!swagger&&($('apiOpQuery').value||$('apiOpPathParams').value||$('apiOpHeaders').value));
 bootstrap.Modal.getOrCreateInstance($('apiOpModal')).show();
}
function apiJsonField(id,label){const raw=$(id).value.trim();if(!raw)return undefined;try{return JSON.parse(raw);}catch{throw new Error(label+' must be valid JSON, e.g. '+($(id).placeholder||'').replace(/^e\.g\.\s*/,''));}}
document.addEventListener('submit',async e=>{
 if(e.target.id!=='apiOpForm')return;e.preventDefault();apiOpError();
 const t=apiPageTarget;if(!t)return;const btn=$('apiOpSave'),id=$('apiOpId').value,old=apiOps.find(x=>String(x.id)===String(id));
 try{
  const path=$('apiOpPath').value.trim();if(!path)throw new Error('Enter the endpoint path, e.g. /api/customers');
  btn.disabled=true;
  if(old&&old.source==='OPENAPI'){ // Swagger endpoint: only the description is changed here
   await api('/api/rest-targets/'+encodeURIComponent(t.id)+'/operations/'+encodeURIComponent(old.id),{method:'PATCH',body:JSON.stringify({summary:$('apiOpSummary').value.trim()})});
  }else{
   const payload={method:$('apiOpMethod').value,path,summary:$('apiOpSummary').value.trim()};
   const q=apiJsonField('apiOpQuery','Query parameters'),pp=apiJsonField('apiOpPathParams','Path parameters'),h=apiJsonField('apiOpHeaders','Headers'),b=apiJsonField('apiOpBody','Request body');
   for(const [k,v,l] of [['query',q,'Query parameters'],['pathParams',pp,'Path parameters'],['headers',h,'Headers']])if(v!==undefined){if(!v||typeof v!=='object'||Array.isArray(v))throw new Error(l+' must be a JSON object, e.g. {"name":"value"}');payload[k]=v;}
   if(b!==undefined)payload.body=b;
   await api('/api/rest-targets/'+encodeURIComponent(t.id)+'/operations',{method:'POST',body:JSON.stringify(payload)});
  }
  bootstrap.Modal.getOrCreateInstance($('apiOpModal')).hide();
  await loadApis();await loadApiPage();
  notice((old?'Endpoint saved: ':'Endpoint added: ')+$('apiOpMethod').value+' '+(old?.path||path)+'.','success');
 }catch(err){apiOpError(err.message);}finally{btn.disabled=false;}
});
// ---- Import from Swagger popup (any API; ↻ in the table imports again from the saved link) ----
async function importApiSwagger(t,url){
 const d=await api('/api/rest-targets/'+encodeURIComponent(t.id)+'/import-openapi',{method:'POST',body:JSON.stringify({specificationUrl:url||''})});
 await loadApis();
 return d.operationCount+' endpoint'+(d.operationCount===1?'':'s')+' imported from Swagger for '+t.name+' ('+d.added+' new, '+d.updated+' updated). Endpoints added by hand stay.';
}
document.addEventListener('submit',async e=>{
 if(e.target.id!=='apiImportForm')return;e.preventDefault();
 const t=apiPageTarget,btn=$('apiImportBtn'),url=$('apiImportUrl').value.trim(),err=$('apiImportError');err.classList.add('d-none');
 if(!t)return;
 if(!url){err.textContent='Enter the Swagger link, e.g. https://api.example.com/swagger/v1/swagger.json';err.classList.remove('d-none');return;}
 btn.disabled=true;btn.textContent='Importing…';
 try{const m=await importApiSwagger(t,url);bootstrap.Modal.getOrCreateInstance($('apiImportModal')).hide();await loadApiPage();notice(m,'success');}
 catch(x){err.textContent=x.message;err.classList.remove('d-none');}finally{btn.disabled=false;btn.textContent='Import';}
});
document.addEventListener('click',async e=>{
 if(e.target.closest('#apiCreate')){openApiModal(null);return;}
 if(e.target.closest('#apiPageBack')){show('apis');return;}
 if(e.target.closest('#apiOpCreate')){openApiOpModal(null);return;}
 if(e.target.closest('#apiImport')&&apiPageTarget){$('apiImportForm').reset();$('apiImportError').classList.add('d-none');$('apiImportUrl').value=apiPageTarget.specification_url||'';bootstrap.Modal.getOrCreateInstance($('apiImportModal')).show();return;}
 const byId=attr=>{const el=e.target.closest('['+attr+']');return el?apiList.find(x=>String(x.id)===String(el.getAttribute(attr))):undefined;};
 let t=byId('data-api-open');if(t){state.apiId=t.id;show('api');return;}
 t=byId('data-api-edit');if(t){openApiModal(t);return;}
 t=byId('data-api-sync');
 if(t){try{notice(await importApiSwagger(t,t.specification_url),'success');}catch(err){notice(err.message);}return;}
 t=byId('data-api-remove');
 if(t){
  const ok=await confirmDanger({title:'Delete this API?',message:'Do you want to delete "'+t.name+'" and its endpoints from this project?',note:'Past test runs and their results are kept. Stories that use this API will need another one.',confirmLabel:'Delete API'});
  if(!ok)return;
  try{await api('/api/rest-targets/'+encodeURIComponent(t.id),{method:'DELETE'});await loadApis();notice('API deleted from this project.','success');}catch(err){notice(err.message);}
  return;
 }
 const ed=e.target.closest('[data-op-edit]');
 if(ed){const o=apiOps.find(x=>String(x.id)===ed.dataset.opEdit);if(o)openApiOpModal(o);return;}
 const rm=e.target.closest('[data-op-remove]');
 if(rm&&apiPageTarget){const o=apiOps.find(x=>String(x.id)===rm.dataset.opRemove);if(!o)return;
  const ok=await confirmDanger({title:'Remove this endpoint?',message:'Do you want to remove '+o.method+' '+o.path+' from "'+apiPageTarget.name+'"?',note:'Past test results are kept. You can add it again later.',confirmLabel:'Remove endpoint'});
  if(!ok)return;
  try{await api('/api/rest-targets/'+encodeURIComponent(apiPageTarget.id)+'/operations/'+encodeURIComponent(o.id),{method:'DELETE'});await loadApis();await loadApiPage();notice(o.method+' '+o.path+' removed.','success');}catch(err){notice(err.message);}
  return;}
});

// Source code tab: the project's GitHub repositories, laid out like Environments —
// + Create, a table (search, paging), 👁 View · ✏ Edit · ⛶ Scan · 🗑 Delete, and one popup for create / edit / view.
let repoList=[];
const repoIcon='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/></svg>';
const repoAccess=r=>'<span class="tn-repo-token'+(r.has_token?' on':'')+'">'+(r.has_token?'🔒 Token saved':'Public · no token')+'</span>';
async function loadRepos(){
 const [d]=await Promise.all([api('/api/projects/'+encodeURIComponent(state.projectId)+'/repositories'),loadCodeStatus(),fetchScans(),loadCiInfo()]);
 repoList=d.repositories||[];
 const role=state.context?.projectRole,canEdit=['PROJECT_MANAGER','QA'].includes(role),isPm=role==='PROJECT_MANAGER';
 $('repoCount').textContent=repoList.length;
 $('repoCreate').hidden=!canEdit;
 $('detailRepos').innerHTML=repoList.map(r=>{
  const name=r.repo_full_name;
  const actions=actionIcon('eye','data-repo-open="view" data-repo-id="'+esc(r.id)+'"','View repository '+name)
   +(canEdit?actionIcon('edit','data-repo-open="edit" data-repo-id="'+esc(r.id)+'"','Edit repository '+name):'')
   // ⛶ Scan the repository's default branch (the whole repository). Other branches, pull requests or commits are chosen per story (Scan by).
   +(canEdit?actionIcon('scan','data-repo-scan="'+esc(r.id)+'"'+(ciEnabled?'':' data-blocked="Code scanning is not enabled on this server."'),'Scan '+name+' (default branch '+(r.default_branch||'main')+')'+(ciEnabled?'':' · code scanning is not enabled on this server')):'')
   +ciIcon(r,isPm)
   +(isPm?actionIcon('remove','data-repo-remove="'+esc(r.id)+'" data-repo-name="'+esc(name)+'"','Delete repository '+name):'');
  return '<tr><td><div class="tn-repo">'+repoIcon+'<a href="'+esc(r.repository_url||'#')+'" target="_blank" rel="noopener"><strong>'+esc(name)+'</strong></a></div><div><span class="tn-provider '+(r.provider==='gitlab'?'gl':r.provider==='git'?'git':'gh')+'">'+providerName(r)+'</span>'+(r.provider==='gitlab'&&r.api_base_url&&r.api_base_url!=='https://gitlab.com'?' <span class="tn-muted small">'+esc(r.api_base_url.replace(/^https:\/\//,''))+'</span>':'')+'</div></td>'
   +'<td>'+esc(r.default_branch||'main')+'</td><td>'+repoAccess(r)+'</td><td>'+ciCell(r)+'</td>'
   +'<td>'+lastScanCell(r)+'</td>'
   +createdCell(r.created_by_name,r.created_at)+updatedCell(r.updated_by_name,r.updated_at,r.created_by_name,r.created_at)
   +'<td><span class="tn-icon-actions">'+actions+'</span></td></tr>';
 }).join('')||'<tr><td colspan="8" class="tn-empty">No repository added yet.'+(canEdit?' Add the first one.':'')+' Testing works without one.</td></tr>';
}
function repoFormError(m){const el=$('repoFormError');el.textContent=m||'';el.classList.toggle('d-none',!m);}
// One popup: Create (+ Create), Edit (✏) or View (👁). The repository name is fixed once linked.
const providerName=r=>r?.provider==='gitlab'?'GitLab':r?.provider==='git'?'Other Git':'GitHub';
// The popup's hints and placeholders follow the chosen provider.
function syncRepoProvider(r){
 const prov=document.querySelector('input[name="repoProvider"]:checked')?.value||'github',gl=prov==='gitlab',git=prov==='git';
 $('repoBaseUrlField').hidden=!gl;
 // Other Git server: the field takes the https:// clone address instead of owner/repository.
 document.querySelector('label[for="repoFullName"]').textContent=git&&!r?'Clone address (HTTPS) *':'Repository *';
 if(git)$('repoFullName').removeAttribute('pattern');else $('repoFullName').setAttribute('pattern','[^/\\s]+(/[^/\\s]+)+');
 $('repoFullName').placeholder=git?'https://git.yourcompany.com/team/app.git':gl?'group/project':'owner/repository';
 $('repoNameHint').textContent=r?'The repository cannot be changed. Delete it and link another one instead.':git?'Any Git server over HTTPS (company Git, Gitea, Bitbucket Server, Azure DevOps …). Pull requests are not available for these: scan a branch or a commit.':gl?'As on GitLab, e.g. gitlab-examples/nodejs (subgroups allowed: group/subgroup/project)':'As on GitHub, e.g. testsmith-io/practice-software-testing';
 $('repoToken').placeholder=r?.has_token?'Leave empty to keep the saved token':git?'Read-only token, or user:token · only for private repositories':gl?'Read-only GitLab token (read_repository) · only for private projects':'Read-only GitHub token (only for private repositories)';
 $('repoTokenHint').textContent='Public '+(gl?'project':'repository')+': leave empty. The token is checked with '+(gl?'GitLab':git?'the Git server':'GitHub')+' and saved encrypted; it is never shown again.'+(git?' Use user:token when the server needs a user name (e.g. Bitbucket).':'');
}
document.addEventListener('change',e=>{if(e.target.name==='repoProvider')syncRepoProvider(null);});
function openRepoModal(mode,r){
 const view=mode==='view',edit=mode==='edit';
 $('repoEditForm').reset();repoFormError('');
 $('repoId').value=r?.id||'';
 $('repoModalTitle').textContent=view?'Repository':edit?'Edit repository':'Add repository';
 $('repoModalSub').textContent=r?r.repo_full_name+' · '+providerName(r):'A GitHub, GitLab or other Git repository of this project';
 // Provider (GitHub / GitLab) and GitLab address: chosen when adding; fixed afterwards.
 const prov=r?.provider==='gitlab'?'gitlab':r?.provider==='git'?'git':'github';
 for(const x of document.querySelectorAll('input[name="repoProvider"]')){x.checked=x.value===prov;x.disabled=!!r;}
 $('repoBaseUrl').value=r?.api_base_url||'';$('repoBaseUrl').readOnly=!!r;
 $('repoFullName').value=r?.repo_full_name||'';$('repoFullName').readOnly=!!r;
 $('repoDefaultBranch').value=r?.default_branch||'';$('repoDefaultBranch').readOnly=view;
 $('repoToken').closest('.tn-field').hidden=view;
 syncRepoProvider(r);
 $('repoRemoveTokenWrap').hidden=!(edit&&r?.has_token);
 $('repoViewInfo').hidden=!view;
 $('repoViewInfo').innerHTML=view?'<div class="tn-kv"><span>Provider</span><span>'+providerName(r)+(r.provider==='gitlab'?' · '+esc(r.api_base_url||'https://gitlab.com'):r.provider==='git'?' · '+esc(r.repository_url||''):'')+'</span></div><div class="tn-kv"><span>Access</span><span>'+repoAccess(r)+'</span></div><div class="tn-kv"><span>Last scan</span><span>'+lastScanCell(r)+'</span></div>'
  +'<div class="tn-kv"><span>Created</span><span>'+esc(r.created_by_name||'—')+' · '+dateTime(r.created_at)+'</span></div><div class="tn-kv"><span>Last updated</span><span>'+esc(r.updated_by_name||r.created_by_name||'—')+' · '+dateTime(r.updated_at||r.created_at)+'</span></div>':'';
 $('repoCiLine').innerHTML=r&&(view||edit)?ciRepoLine(r):'';$('repoCiLine').hidden=!$('repoCiLine').innerHTML;
 $('repoSave').hidden=view;
 bootstrap.Modal.getOrCreateInstance($('repoModal')).show();
}
document.addEventListener('click',async e=>{
 if(e.target.closest('#repoCreate')){openRepoModal('create');return;}
 const open=e.target.closest('[data-repo-open]');
 if(open){const r=repoList.find(x=>String(x.id)===String(open.dataset.repoId));if(r)openRepoModal(open.dataset.repoOpen,r);return;}
 const unlink=e.target.closest('[data-repo-remove]');
 if(unlink){
  const ok=await confirmDanger({title:'Delete this repository?',message:'Do you want to delete "'+unlink.dataset.repoName+'" from this project?',note:'Its saved token is deleted too. Stories keep their code branch name, and past test results are kept. You can link the repository again later.',confirmLabel:'Delete repository'});
  if(!ok)return;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/repositories/'+encodeURIComponent(unlink.dataset.repoRemove),{method:'DELETE'});clearTargetCache();await loadRepos();notice('Repository deleted from this project.','success');}catch(err){notice(err.message);}
  return;
 }
});
// Save: link the repository (or change its default branch), then save / remove the token (GitHub checks a new token first).
document.addEventListener('submit',async e=>{
 if(e.target.id!=='repoEditForm')return;e.preventDefault();repoFormError('');
 const project=requireProject(),btn=$('repoSave');
 let id=$('repoId').value;
 const name=$('repoFullName').value.trim(),branch=$('repoDefaultBranch').value.trim()||'main',token=$('repoToken').value.trim(),drop=$('repoRemoveToken').checked;
 btn.disabled=true;btn.textContent=token?'Checking…':'Saving…';
 try{
  const provider=document.querySelector('input[name="repoProvider"]:checked')?.value||'github';
  if(!id){const d=await api('/api/projects/'+encodeURIComponent(project)+'/repositories',{method:'POST',body:JSON.stringify({provider,apiBaseUrl:provider==='gitlab'?($('repoBaseUrl').value.trim()||'https://gitlab.com'):undefined,repoFullName:name,defaultBranch:branch})});id=d.repository.id;$('repoId').value=id;$('repoFullName').readOnly=true;}
  else await api('/api/projects/'+encodeURIComponent(project)+'/repositories/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({defaultBranch:branch})});
  if(token||drop)await api('/api/projects/'+encodeURIComponent(project)+'/repositories/'+encodeURIComponent(id)+'/token',{method:'PUT',body:JSON.stringify({token:token||''})});
  clearTargetCache();await loadRepos();
  bootstrap.Modal.getOrCreateInstance($('repoModal')).hide();
  notice(token?'Repository saved; token checked and saved.':'Repository saved.','success');
 }catch(err){
  // A new repository stays linked even when its token is refused: the popup stays open to correct the token.
  if(id)await loadRepos().catch(()=>{});
  repoFormError(err.message);
 }finally{btn.disabled=false;btn.textContent='Save';}
});
// ---- Code scans (Code Intelligence): list, findings popup, and starting a scan ----
let ciEnabled=false,ciAiEnabled=false,scanList=[],scanPoll=null,scanFindings=[],currentScanId=null,scanAttemptList=[];
const SCAN_ACTIVE=['QUEUED','PREPARING','RUNNING','NORMALIZING'];
const SCAN_STATUS={QUEUED:'Queued',PREPARING:'Scanning',RUNNING:'Scanning',NORMALIZING:'Scanning',COMPLETED:'Completed',PARTIAL:'Partly completed',FAILED:'Failed',CANCELLED:'Cancelled'};
const SEV_ORDER=['CRITICAL','HIGH','MEDIUM','LOW','INFO'];
const CAT_LABELS={SAST:'SAST',SCA:'SCA',SECRETS:'Secrets',CONTAINER:'Docker',IAC:'Kubernetes / IaC',AI_REVIEW:'AI code review',QUALITY:'Code quality',ACCESSIBILITY:'Accessibility'};
async function loadCodeStatus(){try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/status');ciEnabled=!!d.enabled;ciAiEnabled=!!d.aiEnabled;}catch{ciEnabled=false;ciAiEnabled=false;}syncStoryScanButton();return ciEnabled;}
async function fetchScans(){try{scanList=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/scans')).scans||[];}catch{scanList=[];}renderScans();}
function scanStatusBadge(s){const k=SCAN_ACTIVE.includes(s.status)?'run':s.status==='COMPLETED'?'ok':s.status==='PARTIAL'?'warn':'bad';return '<span class="tn-scan-status '+k+'"'+(s.error?' title="'+esc(hideToolNames(s.error))+'"':'')+'>'+(SCAN_ACTIVE.includes(s.status)?'<span class="tn-scan-spin" aria-hidden="true"></span>':'')+esc(SCAN_STATUS[s.status]||s.status)+'</span>';}
// Findings on the scans list: the total, and one thin bar split by severity (hover shows the numbers).
function sevChips(sum){const b=sum?.bySeverity;if(!b)return '<span class="tn-muted">—</span>';const total=Number(sum.total||0);
 const word=k=>k.charAt(0)+k.slice(1).toLowerCase(),tip=SEV_ORDER.filter(k=>b[k]).map(k=>word(k)+': '+b[k]).join(' · ')||'No findings';
 const sumAll=SEV_ORDER.reduce((n,k)=>n+Number(b[k]||0),0);
 const parts=sumAll?SEV_ORDER.filter(k=>b[k]).map(k=>'<i class="tn-sev-seg tn-sev-'+k.toLowerCase()+'" style="width:'+(Number(b[k])/sumAll*100).toFixed(2)+'%"></i>').join(''):'';
 return '<div class="tn-sev-bar-cell" title="'+esc(tip)+'"><b>'+total+'</b><div class="tn-sev-bar" role="img" aria-label="'+esc(tip)+'">'+parts+'</div></div>';}
// Scan options in plain words: " · only changed files vs main", " · with git history (200 commits)", " · scheduled".
function scanOptionsText(o){o=o||{};return (o.scope==='CHANGED'?' · only changed files'+(o.base?' vs '+o.base:' vs its base'):'')+(o.history?' · with git history ('+(o.historyDepth||200)+' commits)':'')+(o.trigger==='PUSH'?' · started by push':o.trigger==='CI'?' · started by GitHub Actions':o.scheduleId?' · scheduled':'');}
function scanTargetText(s){const v=s.target||'';return (s.target_type==='PULL_REQUEST'?(s.provider==='gitlab'?'Merge request !':'Pull request #')+v:s.target_type==='COMMIT'?'Commit '+v.slice(0,7):'Branch '+v)+(s.commit_sha?' · '+s.commit_sha.slice(0,7):'');}
function lastScanCell(r){const s=scanList.find(x=>String(x.repository_id)===String(r.id));if(!s)return '<span class="tn-muted">None yet</span>';return '<div><b>#'+esc(s.scan_number)+'</b> '+scanStatusBadge(s)+'</div>'+(s.summary?.total!=null?'<div class="tn-muted small">'+Number(s.summary.total)+' findings · '+dateTime(s.completed_at||s.created_at)+'</div>':'');}
function renderScans(){
 if(!$('scanRows'))return;
 $('scanCount').textContent=scanList.length;
 $('scanRows').innerHTML=scanList.map(s=>'<tr><td><strong>#'+esc(s.scan_number)+'</strong></td><td>'+esc(s.repo_full_name)+'</td><td>'+esc(scanTargetText(s)+scanOptionsText(s.options))+'</td>'
  +'<td>'+(s.story_ref?'<span title="'+esc(s.story_title||'')+'">'+esc(s.story_ref)+'</span>':'<span class="tn-muted">—</span>')+'</td>'
  +'<td>'+scanStatusBadge(s)+'</td><td>'+sevChips(s.summary)+'</td>'
  // Times scanned: attempts of this scan (the same thing scanned again), like "Times run" of a test run.
  +'<td data-sort="'+Number(s.times_scanned||1)+'">'+Number(s.times_scanned||1)+'</td>'
  // Created: the first attempt. Last updated: the latest attempt (when it finished / started), by who started it.
  +createdCell(s.first_created_by_name||s.created_by_name,s.first_created_at||s.created_at)
  +updatedCell(s.created_by_name,s.completed_at||s.started_at||s.created_at,s.first_created_by_name||s.created_by_name,s.first_created_at||s.created_at)
  +'<td><span class="tn-icon-actions">'+actionIcon('eye','data-scan-view="'+esc(s.id)+'"','View scan #'+s.scan_number)
   +actionIcon('report','data-scan-report="'+esc(s.id)+'"','Report of scan #'+s.scan_number)
   +(['PROJECT_MANAGER','QA'].includes(state.context?.projectRole)?actionIcon('scan','data-scan-again="'+esc(s.id)+'"','Scan again: scan #'+s.scan_number):'')+'</span></td></tr>').join('')
  ||'<tr><td colspan="10" class="tn-empty">No code scans yet. Use + New scan, ⛶ on a repository (Source code tab), or ⛶ on a Code Intelligence story.</td></tr>';
 // While a scan runs, refresh every few seconds (only while the Source code tab is open).
 clearTimeout(scanPoll);
 if(scanList.some(s=>SCAN_ACTIVE.includes(s.status))&&['source','scans'].includes(state.view))scanPoll=setTimeout(()=>{if(state.view==='source')loadRepos().catch(()=>{});else if(state.view==='scans')loadScansTab().catch(()=>{});},4000);
}
async function startScan(body,label){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/scans',{method:'POST',body:JSON.stringify(body)});
 notice('Scan #'+d.scan.scanNumber+(d.scan.attempt>1?' (attempt '+d.scan.attempt+')':'')+' started for '+label+'. Results appear in the Code scans tab.','success');
 return d.scan;
}
// Story popup ⛶: removed from the form (scan from the Stories list Actions instead); kept harmless if the button returns.
function syncStoryScanButton(){
 const b=$('storyScanCode');if(!b)return;
 const saved=!!$('storyId')?.value;
 // Always full colour like Edit / Play; when it cannot be used yet, clicking it says why.
 b.disabled=false;
 b.dataset.blocked=!ciEnabled?'Code scanning is not enabled on this server.':!saved?'Save the story first, then scan it.':'';
 b.title=b.dataset.blocked||'Scan this story (its saved Scan by and ticked code checks)';
}
// A scan opens as its own page (like a test run): Projects › project › Code scans › Scan #N, with "Back to scans".
async function openScan(id,attempt){state.scanId=id;state.scanAttempt=attempt||null;show('scan');}
// Checks of the shown attempt as summary cards (same style as the Home page cards): what was checked, how many
// problems it found, and its status. Tool names and technical notes stay internal.
const CHECK_INFO={SAST:['Unsafe code patterns','<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="m9 12 2 2 4-4"/>'],
 SCA:['Outdated or vulnerable packages','<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>'],
 SECRETS:['Passwords and keys in code','<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>'],
 AI_REVIEW:['Security review by AI (unverified)','<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/>'],
 QUALITY:['Complex, duplicate or risky code','<path d="M4 19h16M7 15l3-4 3 3 4-6"/>'],
 ACCESSIBILITY:['Accessibility problems (WCAG A / AA)','<circle cx="12" cy="4.5" r="1.8"/><path d="M5 8.5l7 1.5 7-1.5M12 10v4.5M9 21l3-6.5 3 6.5"/>']};
// OWASP Top 10 summary of the shown attempt: open problems per category (one per problem; fixed ones not counted),
// and how far the code scan can check each category (A01 / A04 / A09 only partly: they need the running website too).
// A tile is a filter: click → the findings table shows only that category; click it again (or "Show all") → everything.
const OWASP_TOP10=[['A01','Broken Access Control','Partly checked'],['A02','Cryptographic Failures','Checked'],['A03','Injection','Checked'],
 ['A04','Insecure Design','Partly checked'],['A05','Security Misconfiguration','Checked'],['A06','Vulnerable and Outdated Components','Checked'],
 ['A07','Identification and Authentication Failures','Checked'],['A08','Software and Data Integrity Failures','Checked'],
 ['A09','Security Logging and Monitoring Failures','Partly checked'],['A10','Server-Side Request Forgery','Checked']];
const owaspText=v=>String(v||'').replace(/:2021/,'');
let owaspFilter=null;
// One tile per category: code, number of open problems and name. Severity and details stay in the table below.
// "Partly checked" categories (A01, A04, A09: they need the running website too) are named once in the header.
function owaspSummary(findings){
 const count={};
 for(const g of groupFindings(findings)){if(g.scan_status==='FIXED')continue;const k=String(g.owasp||'').slice(0,3);if(k)count[k]=(count[k]||0)+1;}
 const total=Object.values(count).reduce((a,b)=>a+b,0),active=OWASP_TOP10.find(x=>x[0]===owaspFilter);
 const partly=OWASP_TOP10.filter(x=>x[2]!=='Checked').map(x=>x[0]).join(', ');
 return '<section class="tn-owasp" id="owaspBox" aria-label="OWASP Top 10"><div class="tn-owasp-head"><div><strong>OWASP Top 10</strong>'
  +'<span class="tn-owasp-sub">'+total+' open problem'+(total===1?'':'s')+' · '+esc(partly)+' partly checked (need website testing too)</span></div>'
  +(active?'<div class="tn-owasp-active">Showing only <b>'+esc(active[0]+' · '+active[1])+'</b><button type="button" class="tn-owasp-clear" data-owasp-clear>Show all</button></div>'
   :'<span class="tn-owasp-hint">Click a category to filter the problems</span>')+'</div><div class="tn-owasp-grid">'
  +OWASP_TOP10.map(([k,name,cov])=>{const n=count[k]||0,on=owaspFilter===k;
   return '<button type="button" class="tn-owasp-tile'+(n?' has':'')+(on?' on':'')+'" data-owasp="'+k+'" aria-pressed="'+on+'" title="'+esc(k+' '+name+' · '+n+' open problem(s)'+(cov==='Checked'?'':' · partly checked'))+'"'+(n?'':' disabled')+'>'
    +'<span class="tn-owasp-code">'+k+'</span><span class="tn-owasp-count">'+n+'</span><span class="tn-owasp-name">'+esc(name)+'</span></button>';}).join('')
  +'</div></section>';
}
function refreshOwasp(){const box=$('owaspBox');if(box)box.outerHTML=owaspSummary(scanFindings);renderFindings();}
document.addEventListener('click',e=>{
 const t=e.target.closest('[data-owasp]');
 if(t&&!t.disabled){owaspFilter=owaspFilter===t.dataset.owasp?null:t.dataset.owasp;refreshOwasp();if(owaspFilter)$('scanFindingRows')?.closest('.tn-card')?.scrollIntoView({behavior:'smooth',block:'start'});return;}
 if(e.target.closest('[data-owasp-clear]')){owaspFilter=null;refreshOwasp();}
});
function scanCheckCards(jobs,s){
 const cards=jobs.map(j=>{
  const info=CHECK_INFO[j.category]||[j.category,'<circle cx="12" cy="12" r="8"/>'],n=Number(j.findings_count||0);
  const st=j.status==='COMPLETED'?(n?'found':'clean'):j.status==='FAILED'?'failed':j.status==='SKIPPED'?'skipped':'running';
  const word={found:'Problems found',clean:'No problems',failed:'Check failed',skipped:'Coming soon',running:'Checking…'}[st];
  return '<div class="tn-kpi tn-check-card is-'+st+'"><div class="tn-kpi-label"><span class="tn-kpi-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+info[1]+'</svg></span><span><strong>'+esc(CAT_LABELS[j.category]||j.category)+'</strong><span class="tn-check-what">'+esc(info[0])+'</span></span></div>'
   +'<b>'+(j.status==='COMPLETED'?n:'—')+'</b><div class="tn-check-state">'+esc(word)+'</div>'
   // The check's note, for every state: why it failed or was skipped, and what it covered
   // (e.g. "Rules: php, javascript · Limited coverage (…): SQL", "Not covered: …", "used the saved database…").
   +(j.error?'<div class="tn-kpi-sub tn-check-note-line'+(st==='failed'?' is-failed':'')+'" title="'+esc(hideToolNames(j.error))+'">'+esc(hideToolNames(j.error))+'</div>':'')
   // Scanner and rule versions used (requirement 2.5: kept so a scan can be repeated the same way). Numbers only, no tool names.
   +(j.scanner_version?'<div class="tn-kpi-sub tn-check-note-line tn-check-version" title="'+esc('Versions used: '+hideToolNames(j.scanner_version))+'">Version '+esc(hideToolNames(j.scanner_version))+'</div>':'')+'</div>';
 }).join('');
 return '<div class="tn-check-cards">'+cards+'</div>'+(s.error?'<div class="tn-check-note">'+esc(hideToolNames(s.error))+'</div>':'');
}
async function loadScanPage(){
 if(!state.scanId){show('scans','replace');return;}
 $('scanFindingRows').innerHTML='<tr><td colspan="11" class="tn-empty">Loading scan…</td></tr>';
 // Opened or refreshed directly (not from the Code scans list): ask here if AI is on, or the Ask AI buttons stay hidden.
 const [d]=await Promise.all([api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/scans/'+encodeURIComponent(state.scanId)+(state.scanAttempt?'?attempt='+encodeURIComponent(state.scanAttempt):'')),ciAiEnabled?null:loadCodeStatus()]);
 const s=d.scan,atts=d.attempts||[];scanPage={data:d};scanFindings=d.findings||[];currentScanId=s.id;scanAttemptList=atts;scanAttemptBase={target_type:s.target_type,target:s.target,provider:s.provider};
 // Which attempt is shown: the latest completed one unless another was chosen in History.
 const latest=atts[atts.length-1],isLatest=d.shownAttempt===d.latestAttempt;
 $('scanPageTitle').textContent='Scan #'+s.scan_number;
 // Short: repository · what was scanned · story · status · date (Times scanned is on the History button).
 $('scanPageMeta').innerHTML=esc(s.repo_full_name)+' · '+esc(scanTargetText({...s,commit_sha:null})+scanOptionsText(s.options))+(s.story_ref?' · story '+esc(s.story_ref):'')+' · '+scanStatusBadge(s)+' · '+esc(dateTime(s.created_at))
  +(!isLatest&&latest?' · newest: '+esc(attemptLabel(latest.attempt))+' '+scanStatusBadge(latest):'');
 $('scanHistoryCount').textContent=atts.length;
 $('scanProblemsNote').textContent=isLatest?'Latest':attemptLabel(d.shownAttempt);
 const project=state.context?.project||{};
 $('breadcrumb').innerHTML='<a href="/workspace.html#projects">Projects</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'details'))+'">'+esc(project.name||'Project')+'</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'scans'))+'">Code scans</a><span aria-hidden="true">›</span><span aria-current="page">Scan #'+esc(s.scan_number)+'</span>';
 // One chip per check of the latest attempt: what was checked and how many found. Tool names are not shown.
 owaspFilter=null;
 $('scanJobs').innerHTML=scanCheckCards(d.jobs||[],s)+owaspSummary(d.findings||[]);
 const q=document.querySelector('#view-scan .tn-table-query');if(q)q.value='';
 closeAiDialog();
 renderFindings();
}
// All findings go into the table; its standard search bar (column ▾ + 🔍) and paging filter them, like every other list.
// Scanner names stay internal: any message that mentions them is shown with a neutral word instead.
// Related website security tests (requirement 2.7): the project's security test cases for the same kind of problem
// (same security area as the finding, from its CWE), with their latest result. Code quality findings have none.
const SECURITY_AREA_LABELS={XSS:'Cross-site scripting (XSS)',SQL_COMMAND_INJECTION:'SQL / command injection',CSRF:'CSRF',AUTHENTICATION:'Authentication',ACCESS_CONTROL:'Access control',SESSION_MANAGEMENT:'Session management',COOKIES:'Cookies',FILE_UPLOAD:'File upload',INPUT_VALIDATION:'Input validation',SENSITIVE_DATA_EXPOSURE:'Sensitive data exposure',ERROR_INFORMATION_LEAKAGE:'Error information leakage',LOGGING_AUDIT:'Logging and audit',TLS_TRANSPORT:'TLS / transport',CORS:'CORS',SECURITY_HEADERS:'Security headers',RATE_LIMITING:'Rate limiting',DEPENDENCY_VULNERABILITY_SCAN:'Dependency vulnerabilities'};
function relatedSecurityTests(g){
 if(!g.security_area)return '';
 const area=SECURITY_AREA_LABELS[g.security_area]||g.security_area,tests=(scanPage?.data?.securityTests||[]).filter(t=>t.area===g.security_area);
 return '<h4 class="tn-code-todo-k">Related website security tests · '+esc(area)+'</h4>'
  +(tests.length?'<ul class="tn-problem-places">'+tests.map(t=>'<li><span class="tn-case-id">'+esc(t.case_id)+'</span> '+esc(t.title)+' · '+(t.passed==null?'<span class="tn-muted">not run yet</span>':resultTag(t.passed)+' <span class="tn-muted small">Run #'+esc(t.run_number)+'</span>')+'</li>').join('')+'</ul>'
   :'<p class="tn-muted small">No website security test for '+esc(area)+' in this project yet. Add one (Start testing → Security → '+esc(area)+') to check this problem on the running website too.</p>');
}
function hideToolNames(text){return String(text||'').replace(/\b(OpenGrep|Opengrep|opengrep|Trivy|trivy|Gitleaks|gitleaks|Betterleaks|Lizard|lizard|ESLint|eslint|axe-core)\b/g,'The scanner');}
// Priority (how soon to fix): starts equal to severity; QA / project manager can change it.
// The options carry their text in "label" so the cell's text stays the chosen priority only (the table search reads it).
const PRIORITIES=['CRITICAL','HIGH','MEDIUM','LOW'];
const titleCaseWord=v=>String(v||'').charAt(0)+String(v||'').slice(1).toLowerCase();
function priorityCell(f){
 const canEdit=['PROJECT_MANAGER','QA'].includes(state.context?.projectRole);
 const label='<span class="tn-sev tn-pri-'+f.priority.toLowerCase()+'">'+esc(titleCaseWord(f.priority))+'</span>';
 const changed=f.priority_manual?'<div class="tn-muted small">changed</div>':'';
 if(!canEdit)return label+changed;
 const group=f.ids&&f.ids.length>1?' data-finding-group="'+esc(f.ids.join(','))+'"':'';
 return '<span class="visually-hidden">'+esc(titleCaseWord(f.priority))+'</span><select class="form-select form-select-sm tn-priority-pick tn-pri-'+f.priority.toLowerCase()+'" data-finding-priority="'+esc(f.id)+'"'+group+' aria-label="Priority of '+esc(f.title)+'">'
  +PRIORITIES.map(p=>'<option value="'+p+'" label="'+titleCaseWord(p)+'"'+(p===f.priority?' selected':'')+'></option>').join('')+'</select>'+changed;
}
document.addEventListener('change',async e=>{
 const s=e.target.closest('[data-finding-priority]');if(!s)return;
 // A grouped row changes the priority of every place of that problem.
 const ids=(s.dataset.findingGroup||s.dataset.findingPriority).split(',');
 const members=scanFindings.filter(x=>ids.includes(String(x.id)));if(!members.length)return;
 const before=[...s.options].find(o=>o.defaultSelected)?.value||members[0].priority;s.disabled=true;
 let done=0;
 try{
  for(const f of members){
   await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/findings/'+encodeURIComponent(f.id)+'/priority',{method:'PATCH',body:JSON.stringify({priority:s.value})});
   f.priority=s.value;f.priority_manual=true;done++;
  }
  notice('Priority changed to '+titleCaseWord(s.value)+(members.length>1?' in all '+members.length+' places':'')+' (severity stays '+titleCaseWord(members[0].severity)+').','success');
 }catch(err){notice(err.message+(done?' ('+done+' of '+members.length+' places were changed.)':''));if(!done)s.value=before;}
 finally{
  const cell=s.closest('td');
  if(cell){const g=groupFindings(members)[0];cell.innerHTML=priorityCell(g);}
 }
});
// ---- One row per problem: the same problem (same category, title, CVE / CWE, package, severity) found in several
// places is shown once, with "Found in N places" that opens the list of places inside the row. Every place is
// still stored on its own; this only changes the display. Priority set on the row applies to every place.
const PRIORITY_RANK={CRITICAL:4,HIGH:3,MEDIUM:2,LOW:1};
function groupFindings(list){
 const groups=new Map();
 for(const f of list){
  const key=[f.category,f.title,f.cve||'',f.cwe||'',f.package_name||'',f.severity].join('\u0001');
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(f);
 }
 return [...groups.values()].map(members=>{
  const top=members.reduce((a,b)=>(PRIORITY_RANK[b.priority]||0)>(PRIORITY_RANK[a.priority]||0)?b:a);
  const withAi=members.find(m=>m.has_ai);
  const rep=withAi||members[0];
  // Latest result of the problem: Fixed when every place is gone, Found when any place was found before too, else New.
  const st=members.every(m=>m.scan_status==='FIXED')?'FIXED':members.some(m=>m.scan_status==='FOUND')?'FOUND':members.some(m=>m.scan_status==='NEW')?'NEW':'FOUND';
  const history=(members[0].history||[]).map((h,i)=>({...h,result:members.some(m=>m.history?.[i]?.result==='FOUND')?'FOUND':members.some(m=>m.history?.[i]?.result==='NOT_FOUND')?'NOT_FOUND':'NOT_CHECKED'}));
  return {...rep,members,ids:members.map(m=>m.id),priority:top.priority,priority_manual:members.some(m=>m.priority_manual),
   has_ai:!!withAi,newCount:members.filter(m=>m.is_new).length,scan_status:st,history,
   times_found:history.filter(h=>h.result==='FOUND').length||Math.max(...members.map(m=>m.times_found||1)),times_checked:history.filter(h=>h.result!=='NOT_CHECKED').length||1};
 });
}
function placeText(m){return esc(m.file_path||'—')+(m.line?' <span class="tn-muted">: '+Number(m.line)+'</span>':'');}
// Status: the problem's latest result (Found / New / Fixed), like a test case's Passed / Failed.
const SCAN_RESULT={FOUND:['Found','fail'],NEW:['New','new'],FIXED:['Fixed','pass']};
function scanResultTag(st){const x=SCAN_RESULT[st]||SCAN_RESULT.FOUND;return '<span class="tn-result '+x[1]+'">'+x[0]+'</span>';}
// ---- Accept / Reject a problem (one decision for all its places). QA / project manager.
// Not decided: ✓ Accept and ✗ Reject. Accepted: tag + ✗ to undo. Rejected: the row stays (greyed) with its reason + ✓ to undo.
// Accept makes the task, assigned by the system to the team (worked in the Tasks tab, like a failed test case).
function findingDecision(g){
 if(g.members.some(m=>m.status==='CONFIRMED'))return 'ACCEPTED';
 if(g.members.length&&g.members.every(m=>m.status==='FALSE_POSITIVE'))return 'REJECTED';
 return '';
}
// Decision tag: Accepted (real, task) · Rejected (not real).
function decisionTag(d,attrs){return d==='ACCEPTED'?'<span class="tn-tag success"'+(attrs||'')+'>ACCEPTED</span>':d==='REJECTED'?'<span class="tn-tag danger"'+(attrs||'')+'>REJECTED</span>':'';}
function decisionTitle(m){return m&&m.decided_by_name?' title="'+esc('By '+m.decided_by_name+(m.decided_at?' · '+dateTime(m.decided_at):''))+'"':'';}
function findingActionCell(g,i){
 const d=findingDecision(g),canEdit=['PROJECT_MANAGER','QA'].includes(state.context?.projectRole);
 const ids=esc(g.ids.join(',')),name=g.title;
 const m=g.members.find(x=>x.decided_by_name)||g.members[0];
 const tag=decisionTag(d,decisionTitle(m));
 const reason=d==='REJECTED'&&m.decision_reason?'<div class="tn-muted small tn-reject-reason">'+esc(m.decision_reason)+'</div>':'';
 const icons=!canEdit?'':(d!=='ACCEPTED'?actionIcon('accept','data-accept-finding="'+ids+'"','Accept: '+name):'')+(d!=='REJECTED'?actionIcon('reject','data-reject-finding="'+ids+'"','Reject: '+name):'');
 const eye=i==null?'':actionIcon('eye','data-open-problem="'+i+'"','Details and scan history of '+name);
 return '<td class="tn-finding-actions"><span class="tn-icon-actions">'+eye+icons+'</span>'+(tag?'<div class="tn-decision-tag">'+tag+'</div>':'')+reason+'</td>';
}
async function sendFindingDecision(ids,decision,reason){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/findings/decision',{method:'POST',body:JSON.stringify({findingIds:ids,decision,reason:reason||null,scanId:currentScanId})});
 if(decision==='ACCEPT')notice('Accepted. '+(d.existing?'It already has task '+taskNo(d.task.task_number):'Task '+taskNo(d.task.task_number)+(d.ai?.written?' written by AI':'')+(d.task.assigned_to_name?' and assigned to '+d.task.assigned_to_name:''))+'. See it in Tasks.'+(d.ai&&!d.ai.written?' (Not written by AI: '+d.ai.note+')':''),'success');
 else notice('Rejected.'+(d.task?' Task '+taskNo(d.task.task_number)+' is cancelled.':''),'success');
 // Same row, new state (no reload of the whole popup).
 const me=state.user?.name||state.user?.display_name||null;
 for(const f of scanFindings)if(ids.includes(String(f.id))){f.status=decision==='ACCEPT'?'CONFIRMED':'FALSE_POSITIVE';f.decision_reason=decision==='REJECT'?reason:null;f.decided_by_name=me||f.decided_by_name;f.decided_at=new Date().toISOString();}
 renderFindings();
 try{state.tasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/work-items')).workItems||state.tasks;renderTasks();}catch{}
}
// The Reject popup is used by Code scans AND the Security tab: it is moved to the page body so it can open from either
// (inside the hidden Code scans section it could not be shown on the Security tab).
{const rd=document.getElementById('rejectDialog');if(rd&&rd.parentElement!==document.body)document.body.appendChild(rd);}
function closeRejectDialog(){const d=$('rejectDialog');delete d.dataset.secKey;delete d.dataset.a11yKey;if(d.open)d.close();}
document.addEventListener('click',async e=>{
 const acc=e.target.closest('[data-accept-finding]');
 if(acc&&!acc.disabled){
  acc.disabled=true;acc.classList.add('is-busy');
  if(ciAiEnabled)notice('Accepting… the AI is writing the task.','info');
  try{await sendFindingDecision(acc.dataset.acceptFinding.split(','),'ACCEPT');}catch(err){notice(err.message);acc.disabled=false;acc.classList.remove('is-busy');}
  return;
 }
 const rej=e.target.closest('[data-reject-finding]');
 if(rej){
  const ids=rej.dataset.rejectFinding.split(','),f=scanFindings.find(x=>ids.includes(String(x.id)));
  $('rejectDialogProblem').textContent=f?f.title:'';$('rejectReason').value='';$('rejectDialog').dataset.ids=ids.join(',');
  $('rejectDialog').showModal();$('rejectReason').focus();
  return;
 }
 if(e.target.closest('[data-reject-cancel]')||e.target===$('rejectDialog')){closeRejectDialog();return;}
 const ok=e.target.closest('[data-reject-confirm]');
 if(ok&&!ok.disabled){
  const reason=$('rejectReason').value.trim();
  if(reason.length<3){notice('Please write the reason.');$('rejectReason').focus();return;}
  ok.disabled=true;
  try{const secKey=$('rejectDialog').dataset.secKey,a11yKey=$('rejectDialog').dataset.a11yKey;if(a11yKey){delete $('rejectDialog').dataset.a11yKey;await sendA11yDecision(a11yKey,'REJECTED',reason);}else if(secKey){delete $('rejectDialog').dataset.secKey;await sendSecDecision(secKey,'REJECTED',reason);}else await sendFindingDecision($('rejectDialog').dataset.ids.split(','),'REJECT',reason);closeRejectDialog();}catch(err){notice(err.message);}
  finally{ok.disabled=false;}
 }
});
$('rejectDialog').addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRejectDialog();}});
// Problems table, laid out like a run's Test cases table:
//   Problem · Type · Severity · Priority · Status · Times found · Created · Last updated · AI · Actions
// Created = the first attempt that found it; Last updated = the latest attempt that checked it (or the accept / reject
// decision, if later). 👁 opens the problem (Details + Scan history), like a test case.
function problemDates(g){
 const h=g.history||[],first=h.find(x=>x.result==='FOUND'),last=[...h].reverse().find(x=>x.result!=='NOT_CHECKED');
 const m=g.members.find(x=>x.decided_at);
 let upd={by:last?.by,at:last?.created_at};
 if(m&&(!upd.at||new Date(m.decided_at)>new Date(upd.at)))upd={by:m.decided_by_name,at:m.decided_at};
 return {created:{by:first?.by,at:first?.created_at},updated:upd};
}
function placesShort(g){return g.members.length>1?'Found in '+g.members.length+' places':(g.file_path||'—')+(g.line?' : '+Number(g.line):'');}
let scanGroups=[];
function renderFindings(){
 const all=groupFindings(scanFindings),groups=owaspFilter?all.filter(g=>String(g.owasp||'').startsWith(owaspFilter)):all;scanGroups=groups;
 $('scanFindingRows').innerHTML=groups.map((g,i)=>{
  const rowCls=[findingDecision(g)==='REJECTED'?'tn-finding-rejected':'',g.scan_status==='FIXED'?'tn-finding-fixed':''].filter(Boolean).join(' ');
  const dt=problemDates(g);
  return '<tr'+(rowCls?' class="'+rowCls+'"':'')+'><td><strong>'+esc(g.title)+'</strong><div class="tn-muted small">'+esc(placesShort(g))+(g.package_name?' · '+esc(g.package_name):'')+'</div></td>'
  +'<td>'+esc(CAT_LABELS[g.category]||g.category)+'</td>'
  +'<td data-sort="'+(5-(PRIORITY_RANK[g.severity]||0))+'"><span class="tn-sev tn-sev-'+g.severity.toLowerCase()+'">'+esc(titleCaseWord(g.severity))+'</span></td>'
  +'<td>'+priorityCell(g)+'</td>'
  +'<td>'+scanResultTag(g.scan_status)+'</td>'
  +'<td data-sort="'+Number(g.times_found||1)+'">'+Number(g.times_found||1)+'</td>'
  +createdCell(dt.created.by,dt.created.at)+updatedCell(dt.updated.by,dt.updated.at,dt.created.by,dt.created.at)
  // "Ask AI" until asked, then the dark blue ✦ (one answer for the whole row).
  +'<td>'+(ciAiEnabled?aiButton(g):'<span class="tn-muted small">—</span>')+'</td>'
  +findingActionCell(g,i)+'</tr>';
 }).join('')
  ||'<tr><td colspan="10" class="tn-empty">No findings in this scan.</td></tr>';
 if($('scanProblemsCount'))$('scanProblemsCount').textContent=groups.length;
 $('scanPlacesNote').textContent='';
 const pv=$('problemViewer');if(pv?.open&&pv.dataset.key){const j=scanGroups.findIndex(x=>x.ids.join(',')===pv.dataset.key);if(j>=0)openProblem(j,true);}
}
// ---- Problem view (👁): like a test case's view — Details tab and Scan history tab ----
function showProblemTab(name){for(const b of document.querySelectorAll('[data-problem-tab]')){const on=b.dataset.problemTab===name;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;$('problemPanel'+b.dataset.problemTab).hidden=!on;}}
function openProblem(i,keepTab){
 const g=scanGroups[i];if(!g)return;
 const v=$('problemViewer');v.dataset.key=g.ids.join(',');
 const versions=[...new Set(g.members.map(m=>m.installed_version).filter(Boolean))];
 const d=findingDecision(g),m=g.members.find(x=>x.decided_by_name)||g.members[0];
 $('problemViewerTitle').innerHTML='<span class="tn-sev tn-sev-'+esc(g.severity.toLowerCase())+'">'+esc(titleCaseWord(g.severity))+'</span> '+esc(g.title);
 $('problemViewerMeta').textContent=['Code Intelligence',CAT_LABELS[g.category]||g.category,titleCaseWord(g.priority)+' priority','Scan #'+($('scanPageTitle').textContent.replace(/\D/g,''))].filter(Boolean).join(' · ');
 const places=[...g.members].sort((a,b)=>String(a.file_path).localeCompare(String(b.file_path))||(a.line||0)-(b.line||0)).map(x=>'<li>'+placeText(x)+(x.installed_version&&g.package_name?' <span class="tn-muted">· '+esc(x.installed_version)+'</span>':'')+(x.scan_status==='FIXED'?' <span class="tn-hist-not_found">· fixed</span>':'')+'</li>').join('');
 $('problemPanelDetails').innerHTML='<div class="tn-case-status">'
  +'<span>Status</span><div>'+scanResultTag(g.scan_status)+'</div>'
  +'<span>Times found</span><div>'+Number(g.times_found||1)+'/'+Number(g.times_checked||1)+'</div>'
  +'<span>Decision</span><div>'+(d?decisionTag(d):'<span class="tn-muted">Not decided</span>')+(d&&m.decided_by_name?' <span class="tn-muted">'+esc(m.decided_by_name)+(m.decided_at?' · '+esc(dateTime(m.decided_at)):'')+'</span>':'')+(d==='REJECTED'&&m.decision_reason?'<div class="tn-muted small">'+esc(m.decision_reason)+'</div>':'')+'</div>'
  +'</div>'
  +'<div class="tn-task-grid tn-problem-grid">'
  +'<span>Category</span><span>Code Intelligence</span><span>Type</span><span>'+esc(CAT_LABELS[g.category]||g.category)+'</span>'
  +'<span>Severity</span><span>'+esc(titleCaseWord(g.severity))+'</span><span>Priority</span><span>'+priorityTag(g.priority)+'</span>'
  +'<span>Package / fix</span><span>'+(g.package_name?esc(g.package_name+(versions.length?' '+versions.join(', '):''))+(g.fixed_version?' · fix: '+esc(g.fixed_version):''):'—')+'</span>'
  +'<span>'+(g.category==='ACCESSIBILITY'?'WCAG':'CWE / CVE')+'</span><span>'+esc([g.cwe,g.cve].filter(Boolean).join(' · ')||'—')+'</span>'
  +'<span>OWASP</span><span>'+esc(owaspText(g.owasp)||'—')+'</span><span>Confidence</span><span>'+esc(g.confidence?titleCaseWord(g.confidence)+(g.category==='SECRETS'?' · suspected secret, not verified':''):'—')+'</span>'
  +'</div>'+relatedSecurityTests(g)
  +'<h4 class="tn-code-todo-k">Where ('+g.members.length+' place'+(g.members.length===1?'':'s')+')</h4><ul class="tn-problem-places">'+places+'</ul>'
  +(g.message?'<details class="tn-task-steps"><summary>Scanner details</summary><p class="tn-code-scanner-text">'+esc(g.message)+'</p></details>':'');
 const hist=[...(g.history||[])].reverse();
 const word={FOUND:['Found','fail'],NOT_FOUND:['Not found','pass'],NOT_CHECKED:['Not checked','']};
 $('problemHistoryCount').textContent=hist.length;
 const scan=scanAttemptList.length?scanAttemptList:[];
 $('problemHistoryBody').innerHTML=hist.map(h=>{const a=scan.find(x=>x.attempt===h.attempt)||{};const w=word[h.result];
  return '<tr><td><strong>'+esc(attemptLabel(h.attempt))+'</strong></td><td>'+esc(scanTargetText({...scanAttemptBase,commit_sha:h.commit_sha||a.commit_sha}))+'</td><td>'+(w[1]?'<span class="tn-result '+w[1]+'">'+w[0]+'</span>':'<span class="tn-muted">'+w[0]+'</span>')+'</td>'+createdCell(h.by||a.created_by_name,h.created_at)
   // AI: like a test case's Reports column — on attempts that found the problem (one AI answer for the problem).
   +'<td>'+(h.result==='FOUND'&&ciAiEnabled?aiButton(g):'<span class="tn-muted">—</span>')+'</td></tr>';}).join('')
  ||'<tr><td colspan="5" class="tn-empty">No scan history.</td></tr>';
 if(!keepTab)showProblemTab('Details');
 if(!v.open)v.showModal();
}
let scanAttemptBase={};
document.addEventListener('click',e=>{
 const o=e.target.closest('[data-open-problem]');if(o){openProblem(Number(o.dataset.openProblem));return;}
 const t=e.target.closest('[data-problem-tab]');if(t){showProblemTab(t.dataset.problemTab);return;}
 const v=$('problemViewer');if(v?.open&&(e.target.closest('[data-close-problem]')||e.target===v))v.close();
});
// ---- Download report: the scan's summary and every problem with its latest result (an HTML file, like the AI report) ----
function scanReportHtml(d){
 const sc=d.scan,groups=groupFindings(d.findings||[]),project=state.context?.project||{};
 const title='Scan #'+sc.scan_number+(d.shownAttempt?' · '+attemptLabel(d.shownAttempt):''),meta=[sc.repo_full_name,scanTargetText(sc),sc.story_ref?'story '+sc.story_ref:'',titleCaseWord(sc.status),'Times scanned: '+(d.attempts||[]).length,'last by '+(sc.created_by_name||'')+' · '+dateTime(sc.created_at)].filter(Boolean).join(' · ');
 const count=k=>groups.filter(g=>g.scan_status===k).length,sev=k=>groups.filter(g=>g.severity===k).length;
 const rows=groups.map(g=>{const d=findingDecision(g);return '<tr><td>'+esc(titleCaseWord(g.severity))+'</td><td>'+esc(CAT_LABELS[g.category]||g.category)+'</td><td><b>'+esc(g.title)+'</b><div class="m">'+esc(placesShort(g))+'</div></td><td>'+esc(SCAN_RESULT[g.scan_status]?.[0]||'Found')+'</td><td>'+Number(g.times_found||1)+'/'+Number(g.times_checked||1)+'</td><td>'+(g.package_name?esc(g.package_name)+(g.fixed_version?'<div class="m">fix: '+esc(g.fixed_version)+'</div>':''):'—')+'</td><td>'+esc([g.cwe,g.cve].filter(Boolean).join(' · ')||'—')+'</td><td>'+esc(owaspText(g.owasp)||'—')+'</td><td>'+(d?esc(titleCaseWord(d)):'—')+'</td></tr>';}).join('');
 return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+' report</title><style>body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;margin:24px;padding-top:28px}h1{font-size:20px;margin:0 0 4px}.m{color:#64748b;font-size:12px}table{border-collapse:collapse;width:100%;margin-top:14px;font-size:13px}th,td{border-bottom:1px solid #e2e8f0;padding:7px 8px;text-align:left;vertical-align:top}th{background:#f8fafc;font-size:12px;color:#475569}.sum{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}.sum div{border:1px solid #e2e8f0;border-radius:8px;padding:8px 12px}</style></head><body>'
  +'<h1>'+esc(title)+' · '+esc(project.name||'')+'</h1><div class="m">'+esc(meta)+'</div><div class="m">Report created '+esc(dateTime(new Date().toISOString()))+'</div>'
  +'<div class="sum"><div><b>'+groups.length+'</b> problems</div><div><b>'+count('FOUND')+'</b> found</div><div><b>'+count('NEW')+'</b> new</div><div><b>'+count('FIXED')+'</b> fixed</div><div>Critical '+sev('CRITICAL')+' · High '+sev('HIGH')+' · Medium '+sev('MEDIUM')+' · Low '+sev('LOW')+'</div></div>'
  +'<table><thead><tr><th>Severity</th><th>Type</th><th>Problem</th><th>Status</th><th>Times found</th><th>Package / fix</th><th>CWE / CVE</th><th>OWASP</th><th>Decision</th></tr></thead><tbody>'+rows+'</tbody></table></body></html>';
}
// Code scans list → 📄: the report opens in a new tab with Download at the top right (same as the run reports).
// If the browser blocks new tabs, the file is downloaded instead.
function showScanReport(d,tab){
 const html=scanReportHtml(d),name='Scan-'+d.scan.scan_number+'-report-'+String(state.context?.project?.reference_no||'project').replace(/[^\w-]+/g,'_')+'.html';
 if(tab&&!tab.closed){
  const data='data:text/html;charset=utf-8;base64,'+btoa(unescape(encodeURIComponent(html)));
  const bar='<div style="position:fixed;top:18px;right:18px;z-index:99"><a href="'+data+'" download="'+esc(name)+'" style="display:inline-block;padding:8px 14px;border-radius:9px;background:#0f1f5c;color:#fff;font:600 13px system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px rgba(15,23,42,.25)">Download</a></div>';
  const page=html.replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="script-src \'none\'">').replace(/<body([^>]*)>/,'<body$1>'+bar);
  tab.location.href=URL.createObjectURL(new Blob([page],{type:'text/html'}));return;
 }
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html'}));a.download=name;
 document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1000);
}
document.addEventListener('click',async e=>{
 const rep=e.target.closest('[data-scan-report]');
 if(rep&&!rep.disabled){rep.disabled=true;const tab=reportTab();try{showScanReport(await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/scans/'+encodeURIComponent(rep.dataset.scanReport)),tab);}catch(err){if(tab&&!tab.closed)tab.close();notice(err.message);}finally{rep.disabled=false;}return;}
 // Code scans list → scan icon: the same scan again (its next attempt), like ▶ re-run on a test run.
 const again=e.target.closest('[data-scan-again]');
 if(again&&!again.disabled){again.disabled=true;try{const row=scanList.find(x=>String(x.id)===again.dataset.scanAgain);await startScan({scanId:again.dataset.scanAgain},'scan #'+(row?.scan_number||''));await loadScansTab();}catch(err){notice(err.message);}finally{again.disabled=false;}}
});
// ---- AI on demand: explain one finding (meaning · real risk? · suggested priority · fix), shown as "AI · unverified" ----
// The same AI sparkle icon used on the AI buttons (Runs & reports, findings).
const AI_ICON='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+iconPaths.ai+'</svg>';
const AI_RISK={LIKELY_REAL:['Likely real','real'],POSSIBLE:['Possible','possible'],LIKELY_FALSE_POSITIVE:['Likely false alarm','false']};
function aiCodeBlock(snippet,start,focusLine){
 if(!snippet)return '<div class="tn-muted small">No code lines for this finding (e.g. a package finding).</div>';
 return '<pre class="tn-ai-code">'+String(snippet).split('\n').map((l,i)=>{const n=(start||1)+i;return '<span class="'+(n===focusLine?'hl':'')+'">'+String(n).padStart(4)+' | '+esc(l)+'</span>';}).join('')+'</pre>';
}
// AI column: "Ask AI" text button until the AI has answered for this finding, then the dark blue ✦ icon.
function aiButton(f){
 if(f.has_ai)return '<span class="tn-icon-actions tn-ai-cell">'+actionIcon('ai','data-finding-ai="'+esc(f.id)+'"','Show the AI explanation of '+f.title)+'</span>';
 const t='Explain with AI: '+f.title;
 return '<span class="tn-ai-cell"><button type="button" class="tn-ai-ask" data-finding-ai="'+esc(f.id)+'" title="'+esc(t)+'" aria-label="'+esc(t)+'">'+AI_ICON+'<span>Ask AI</span></button></span>';
}
// Header of an AI answer. In the new tab there is no close button (the user closes the tab).
function aiHead(f,extra,inTab){
 return '<div class="tn-ai-head"><b class="tn-ai-title" id="aiDialogTitle">'+AI_ICON+' AI explanation</b>'+(extra||'')
  +(inTab?'':'<button type="button" class="btn-close ms-auto" data-ai-close aria-label="Close AI explanation"></button>')+'</div>';
}
function aiAnswerHtml(f,r,inTab){
 const risk=AI_RISK[r.realRisk]||AI_RISK.POSSIBLE;
 return aiHead(f,'<span class="tn-ai-badge">AI · unverified</span><span class="tn-muted small">'+esc(f.title)+' · '+esc(f.file_path||'')+(f.line?' : '+Number(f.line):'')+'</span>',inTab)
  +'<div class="tn-ai-grid"><div>'
  +'<div class="tn-ai-k">What it means</div><div>'+esc(r.meaning)+'</div>'
  +'<div class="tn-ai-k">Real risk?</div><div><span class="tn-ai-risk '+risk[1]+'">'+risk[0]+'</span> '+esc(r.riskReason||'')+'</div>'
  +'<div class="tn-ai-k">Suggested priority</div><div><span class="tn-sev tn-pri-'+String(r.suggestedPriority).toLowerCase()+'">'+esc(titleCaseWord(r.suggestedPriority))+'</span> <span class="tn-muted small">(current: '+esc(titleCaseWord(f.priority))+'; change it in the Priority column if you agree)</span></div>'
  +'<div class="tn-ai-k">How to fix</div><div>'+esc(r.fix||'—')+'</div>'
  +'</div><div>'
  +'<div class="tn-ai-k" style="margin-top:0">Code around the finding (secrets masked)</div>'+aiCodeBlock(r.snippet,r.snippetStart,f.line)
  +(r.fixCode?'<div class="tn-ai-k">Suggested code</div><pre class="tn-ai-code fix">'+esc(r.fixCode)+'</pre>':'')
  +'<div class="tn-muted small mt-2">'+(r.cached?'Saved answer':'New answer')+(r.createdBy?' · asked by '+esc(r.createdBy):'')+(r.createdAt?' · '+esc(dateTime(r.createdAt)):'')+' · <button type="button" class="tn-link-btn" data-ai-refresh="'+esc(f.id)+'">Ask again</button></div>'
  +'</div></div>';
}
// ---- The AI answer opens in its own browser tab (like the AI report in Runs & reports), with a Download button.
// The tab is opened at once on the click (so the browser allows it) and filled when the answer arrives.
// If the browser blocks new tabs, the answer shows in the popup instead.
const AI_TAB_CSS='*{box-sizing:border-box}body{margin:0;background:#f5f8ff;color:#0f172a;font:14px/1.55 Inter,"Segoe UI",system-ui,sans-serif}'
 +'main{max-width:1180px;margin:0 auto;padding:26px 22px 80px}.brand{font-weight:700;color:#0f1f5c;font-size:13px;letter-spacing:.02em;margin-bottom:14px}'
 +'.tn-ai-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding-bottom:12px;margin-bottom:6px;border-bottom:1px solid #c7d2fe}'
 +'.tn-ai-title{display:inline-flex;align-items:center;gap:6px;color:#0f1f5c;font-size:18px}.tn-ai-title svg{width:18px;height:18px}'
 +'.tn-ai-badge{font-size:10.5px;font-weight:700;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:99px;padding:1px 8px}'
 +'.tn-muted{color:#64748b}.small{font-size:12.5px}.tn-ai-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:22px}'
 +'@media(max-width:820px){.tn-ai-grid{grid-template-columns:1fr}}'
 +'.tn-ai-k{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#64748b;margin:12px 0 3px}'
 +'.tn-ai-risk,.tn-sev{display:inline-block;font-size:11.5px;font-weight:700;border-radius:99px;padding:1px 9px;margin-right:4px;border:1px solid transparent}'
 +'.tn-ai-risk.real{background:#fef2f2;color:#b91c1c}.tn-ai-risk.possible{background:#fffbeb;color:#b45309}.tn-ai-risk.false{background:#f0fdf4;color:#15803d}'
 +'.tn-pri-critical{background:#fef2f2;color:#b91c1c;border-color:#fecaca}.tn-pri-high{background:#fff7ed;color:#c2410c;border-color:#fed7aa}'
 +'.tn-pri-medium{background:#eef2ff;color:#1d4ed8;border-color:#c7d2fe}.tn-pri-low{background:#f0fdf4;color:#15803d;border-color:#bbf7d0}'
 +'.tn-ai-code{font:12.5px/1.55 ui-monospace,Consolas,monospace;background:#0f172a;color:#e2e8f0;border-radius:9px;padding:9px 0;margin:0;white-space:pre;overflow-x:auto}'
 +'.tn-ai-code span{display:block;padding:0 12px}.tn-ai-code span.hl{background:#7f1d1d}.tn-ai-code.fix{padding:9px 12px;background:#14532d}'
 +'.mt-2{margin-top:10px}.tn-link-btn{border:0;background:none;padding:0;color:#1d4ed8;font:inherit;text-decoration:underline;cursor:pointer}'
 +'.alert{border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:10px;padding:12px 14px;margin-top:12px}'
 +'.topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}.topbar .brand{margin:0}'
 +'.dl{padding:8px 14px;border-radius:9px;background:#0f1f5c;color:#fff;font:600 13px system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px rgba(15,23,42,.25)}';
function writeAiTab(tab,f,inner,done){
 const project=state.context?.project||{};
 const page=(extraHead,bar)=>'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc('AI explanation · '+f.title)+'</title><style>'+AI_TAB_CSS+'</style>'+extraHead+'</head><body><main><div class="topbar"><div class="brand">TestNexus · '+esc(project.name||'')+'</div>'+bar+'</div>'+inner+'</main></body></html>';
 let bar='';
 if(done){
  // The downloaded copy is a plain page: no "Ask again" (it only works inside TestNexus).
  const copy=page('<style>[data-ai-refresh]{display:none}</style>','');
  const name='AI-explanation-'+String(f.title||'finding').replace(/[^\w]+/g,'-').slice(0,60)+'-'+String(project.reference_no||'project').replace(/[^\w-]+/g,'_')+'.html';
  bar='<a class="dl" href="data:text/html;charset=utf-8;base64,'+btoa(unescape(encodeURIComponent(copy)))+'" download="'+esc(name)+'">Download</a>';
 }
 tab.document.open();tab.document.write(page('',bar));tab.document.close();
 // "Ask again" in the tab asks the AI again and refreshes the same tab.
 tab.document.addEventListener('click',e=>{const r=e.target.closest('[data-ai-refresh]');if(r){e.preventDefault();explainFinding(r.dataset.aiRefresh,true,tab);}});
}
function renderAiPanel(f,r){$('scanAiPanel').innerHTML=aiAnswerHtml(f,r,false);openAiDialog();}
function openAiDialog(){const d=$('aiDialog');if(!d.open)d.showModal();}
function closeAiDialog(){const d=$('aiDialog');if(d.open)d.close();$('scanAiPanel').innerHTML='';}
// Esc closes only the AI popup, not the findings popup under it.
$('aiDialog').addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeAiDialog();}});
$('aiDialog').addEventListener('click',e=>{if(e.target===$('aiDialog'))closeAiDialog();});
// ---- History (next to "Back to scans"): every attempt of this scan; 👁 shows that attempt's findings on this page,
// 📄 opens that attempt's report in a new tab. Same columns as a run's history. ----
let scanPage={data:null};
function openScanHistory(){
 const d=scanPage.data;if(!d)return;
 const atts=[...(d.attempts||[])].reverse(),s=d.scan,done=a=>['COMPLETED','PARTIAL'].includes(a.status);
 $('scanHistoryTitle').textContent='Scan #'+s.scan_number+' · Scan history';
 $('scanHistoryMeta').textContent=[s.repo_full_name,scanTargetText(s),s.story_ref?'story '+s.story_ref:'','Times scanned: '+atts.length].filter(Boolean).join(' · ');
 const diff=(v,a,cls)=>a.compared_with?'<span class="tn-diff '+cls+'">'+(cls==='new'?'+':'−')+Number(v||0)+'</span>':'<span class="tn-muted">—</span>';
 $('scanHistoryBody').innerHTML=atts.map(a=>{const cur=a.attempt===d.shownAttempt;
  return '<tr'+(cur?' class="is-current"':'')+'><td><strong>'+esc(attemptLabel(a.attempt))+'</strong>'+(cur?'<div class="tn-muted small">showing</div>':'')+'</td>'
   +'<td>'+esc(scanTargetText({...s,commit_sha:a.commit_sha}))+'</td><td>'+esc([...(a.ran||[])].sort((x,y)=>['SAST','SCA','SECRETS','QUALITY','ACCESSIBILITY','AI_REVIEW'].indexOf(x)-['SAST','SCA','SECRETS','QUALITY','ACCESSIBILITY','AI_REVIEW'].indexOf(y)).map(c=>CAT_LABELS[c]||c).join(' · ')||'—')+'</td><td>'+scanStatusBadge(a)+'</td>'
   +'<td>'+(done(a)?Number(a.problems||0):'<span class="tn-muted">—</span>')+'</td><td>'+diff(a.new_count,a,'new')+'</td><td>'+diff(a.fixed_count,a,'fixed')+'</td>'
   +createdCell(a.created_by_name,a.created_at)
   +'<td><span class="tn-icon-actions">'+(done(a)?actionIcon('eye','data-scan-attempt-open="'+a.attempt+'"','Findings of '+attemptLabel(a.attempt))+actionIcon('report','data-scan-attempt-report="'+a.attempt+'"','Report of '+attemptLabel(a.attempt)):'<span class="tn-muted">—</span>')+'</span></td></tr>';}).join('')
  ||'<tr><td colspan="9" class="tn-empty">No attempts yet.</td></tr>';
 if(!$('scanHistoryDialog').open)$('scanHistoryDialog').showModal();
}
document.addEventListener('click',async e=>{
 if(e.target.closest('#scanHistoryOpen')){openScanHistory();return;}
 const dlg=$('scanHistoryDialog');
 const o=e.target.closest('[data-scan-attempt-open]');
 if(o){dlg.close();await openScan(state.scanId,Number(o.dataset.scanAttemptOpen));return;}
 const rp=e.target.closest('[data-scan-attempt-report]');
 if(rp&&!rp.disabled){rp.disabled=true;const tab=reportTab();try{showScanReport(await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/scans/'+encodeURIComponent(state.scanId)+'?attempt='+encodeURIComponent(rp.dataset.scanAttemptReport)),tab);}catch(err){if(tab&&!tab.closed)tab.close();notice(err.message);}finally{rp.disabled=false;}return;}
 if(dlg?.open&&(e.target.closest('[data-close-scan-history]')||e.target===dlg))dlg.close();
});
// "Back to scans" on the scan page. Opened from a task ("Scan results ↗"): goes back to that task in Tasks.
let scanReturnTask=null;
$('scanPageBack').addEventListener('click',async()=>{
 closeAiDialog();
 const id=scanReturnTask;scanReturnTask=null;
 if(!id){show('scans');return;}
 show('tasks');try{await openTask(id);}catch(err){notice(err.message);}
});
async function explainFinding(id,refresh,tab){
 const f=scanFindings.find(x=>String(x.id)===String(id));if(!f)return;
 if(!tab||tab.closed)tab=window.open('','_blank');
 const inTab=()=>tab&&!tab.closed;
 const btns=[...document.querySelectorAll('[data-finding-ai="'+id+'"]')];btns.forEach(b=>{b.disabled=true;b.setAttribute('aria-busy','true');b.title='Asking AI…';});
 const asking=aiHead(f,'<span class="tn-muted small">Asking the AI about '+esc(f.title)+'…</span>',!!tab);
 if(inTab())writeAiTab(tab,f,asking,false);else{$('scanAiPanel').innerHTML=asking;openAiDialog();}
 try{
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/findings/'+encodeURIComponent(id)+'/explain'+(refresh?'?refresh=1':''),{method:'POST',body:'{}'});
  f.has_ai=true;
  if(inTab())writeAiTab(tab,f,aiAnswerHtml(f,d.review,true),true);else if(!tab)renderAiPanel(f,d.review);
 }catch(err){
  const html=aiHead(f,'',!!tab)+'<div class="alert alert-danger mb-0">'+esc(err.message)+'</div>';
  if(inTab())writeAiTab(tab,f,html,false);else if(!tab){$('scanAiPanel').innerHTML=html;openAiDialog();}
 }
 finally{btns.forEach(b=>{const cell=b.closest('.tn-ai-cell');if(cell)cell.outerHTML=aiButton(f);else{b.disabled=false;b.removeAttribute('aria-busy');}});}
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-finding-ai]');if(b){explainFinding(b.dataset.findingAi,false);return;}
 const r=e.target.closest('[data-ai-refresh]');if(r){explainFinding(r.dataset.aiRefresh,true);return;}
 if(e.target.closest('[data-ai-close]'))closeAiDialog();
});
document.addEventListener('click',async e=>{
 const view=e.target.closest('[data-scan-view]');
 if(view){try{await openScan(view.dataset.scanView);}catch(err){notice(err.message);}return;}
 const repoScan=e.target.closest('[data-repo-scan]');
 if(repoScan&&!repoScan.disabled){
  if(repoScan.dataset.blocked){notice(repoScan.dataset.blocked);return;}
  const r=repoList.find(x=>String(x.id)===String(repoScan.dataset.repoScan));if(!r)return;
  repoScan.disabled=true;
  try{await startScan({repositoryId:r.id},r.repo_full_name+' ('+(r.default_branch||'main')+')');await loadRepos();}catch(err){notice(err.message);repoScan.disabled=false;}
  return;
 }
 // Code-problem task (Tasks tab): scan again what its scan scanned, to check the fix. Same as a code story's scan icon.
 const scanTask=e.target.closest('[data-scan-task]');
 if(scanTask&&!scanTask.disabled){
  scanTask.disabled=true;
  const t=(state.tasks||[]).find(x=>String(x.id)===scanTask.dataset.scanTask);
  try{await startScan({taskId:scanTask.dataset.scanTask},'task '+(t?taskNo(t.task_number):''));show('scans');}
  catch(err){notice(err.message);}
  finally{scanTask.disabled=false;}
  return;
 }
 const scanStory=e.target.closest('[data-scan-story]');
 if(scanStory&&!scanStory.disabled){
  scanStory.disabled=true;
  const story=(state.context?.stories||[]).find(s=>String(s.id)===scanStory.dataset.scanStory);
  try{await startScan({storyId:scanStory.dataset.scanStory},'story '+(story?.reference_no||story?.title||''));show('scans');}
  catch(err){notice(err.message);}
  finally{scanStory.disabled=false;}
  return;
 }
 if(e.target.closest('#storyScanCode')&&!$('storyScanCode').disabled){
  const b=$('storyScanCode');
  if(b.dataset.blocked){$('storyBranchHint').textContent=b.dataset.blocked;return;}
  b.disabled=true;
  try{const s=await startScan({storyId:$('storyId').value},'this story');$('storyBranchHint').textContent='Scan #'+s.scanNumber+' started. See the Code scans tab.';}
  catch(err){$('storyBranchHint').textContent=err.message;}
  finally{syncStoryScanButton();}
 }
});
// ---- Code scans tab: the scan list and "+ New scan" (repository, branch / pull request / commit, checks) ----
async function loadScansTab(){
 const role=state.context?.projectRole,canEdit=['PROJECT_MANAGER','QA'].includes(role);
 const [d]=await Promise.all([api('/api/projects/'+encodeURIComponent(requireProject())+'/repositories'),loadCodeStatus(),fetchScans()]);
 repoList=d.repositories||[];
 const b=$('scanCreate');b.hidden=!canEdit;b.disabled=false;
 b.dataset.blocked=!ciEnabled?'Code scanning is not enabled on this server.':!repoList.length?'Add a repository in the Source code tab first.':'';
 b.title=b.dataset.blocked||'Start a scan';
 $('allowlistAdd').hidden=!canEdit;
 loadSchedules().catch(()=>{});loadAllowlist().catch(()=>{});
}
// ---- Scheduled scans (Code scans tab): repeat daily / weekly; pause ⏸ / resume ▶ and remove 🗑 ----
const WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
let scheduleList=[];
async function loadSchedules(){
 let d;try{d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/schedules');}catch(err){$('scheduleRows').innerHTML='<tr><td colspan="8" class="tn-empty">'+esc(err.message)+'</td></tr>';return;}
 scheduleList=d.schedules||[];
 const canEdit=['PROJECT_MANAGER','QA'].includes(state.context?.projectRole);
 $('scheduleCount').textContent=scheduleList.length;
 $('scheduleRows').innerHTML=scheduleList.map(x=>{
  const push=x.frequency==='ON_PUSH';
  const repeat=push?'On every push':(x.frequency==='WEEKLY'?'Weekly, '+WEEKDAYS[x.weekday]:'Daily')+' at '+String(x.hour).padStart(2,'0')+':00';
  const last=x.last_scan_number?'<a href="'+esc('/workspace.html?projectId='+encodeURIComponent(state.projectId)+'&scanId='+encodeURIComponent(x.last_scan_id)+'#scan')+'">Scan #'+esc(x.last_scan_number)+'</a> '+scanStatusBadge({status:x.last_scan_status}):'<span class="tn-muted">Not yet</span>';
  const err=x.last_error?'<div class="tn-muted small text-danger">'+esc(hideToolNames(x.last_error))+'</div>':'';
  const next=!x.enabled?'<span class="tn-tag warn">PAUSED</span>':push?'On the next commit'+'<div class="tn-muted small">'+(x.last_push_at?'Last webhook call '+esc(dateTime(x.last_push_at)):'No webhook call yet')+'</div>':esc(dateTime(x.next_run_at));
  const acts=canEdit?(push?actionIcon('link','data-schedule-webhook="'+esc(x.id)+'"','Webhook: address and secret for GitHub / GitLab'):'')+actionIcon('edit','data-schedule-edit="'+esc(x.id)+'"','Edit this schedule')+(x.enabled?actionIcon('pause','data-schedule-pause="'+esc(x.id)+'"','Pause this schedule'):actionIcon('play','data-schedule-resume="'+esc(x.id)+'"','Resume this schedule'))+actionIcon('remove','data-schedule-remove="'+esc(x.id)+'"','Remove this schedule'):'';
  return '<tr><td>'+esc(x.repo_full_name||'—')+'</td><td>'+esc(scanTargetText({...x,commit_sha:null})+scanOptionsText(x.options))+'</td><td>'+esc((x.checks||[]).map(c=>c.replace('CODE_','')).join(', '))+'</td><td>'+esc(repeat)+'</td><td>'+next+'</td><td>'+last+err+'</td>'+createdCell(x.created_by_name,x.created_at)+'<td><span class="tn-icon-actions">'+(acts||'<span class="tn-muted">—</span>')+'</span></td></tr>';
 }).join('')||'<tr><td colspan="8" class="tn-empty">No scheduled scans. Choose Repeat: Daily, Weekly or On every push in + New scan.</td></tr>';
}
// One popup at a time: a form opened from a list popup (+ Add, ✏ Edit) hides the list; closing the form
// (×, Cancel, Esc or after saving) shows the list again, with its latest rows.
function openChildDialog(childId,parentId){
 const child=$(childId),parent=$(parentId);
 if(parent?.open){child.dataset.returnTo=parentId;parent.close();}else delete child.dataset.returnTo;
 child.showModal();
}
for(const id of ['allowlistDialog','scheduleEditDialog','webhookDialog','secResultDialog','secCustomDialog']){
 $(id)?.addEventListener('close',()=>{const d=$(id),back=d.dataset.returnTo;delete d.dataset.returnTo;
  if(back&&$(back)&&!$(back).open){$(back).showModal();if(back==='secretAllowlistDialog')loadAllowlist().catch(()=>{});else loadSchedules().catch(()=>{});}});
}
// Schedules and Secret allowlist open as popups from the buttons next to "+ New scan" (like a scan's History).
document.addEventListener('click',e=>{
 if(e.target.closest('#schedulesOpen')){loadSchedules().catch(()=>{});const d=$('schedulesDialog');if(!d.open)d.showModal();return;}
 if(e.target.closest('#allowlistOpen')){loadAllowlist().catch(()=>{});const d=$('secretAllowlistDialog');if(!d.open)d.showModal();return;}
 const sd=$('schedulesDialog');if(sd?.open&&!$('scheduleEditDialog').open&&!$('webhookDialog').open&&(e.target.closest('[data-close-schedules]')||e.target===sd)){sd.close();return;}
 const ad=$('secretAllowlistDialog');if(ad?.open&&!$('allowlistDialog').open&&(e.target.closest('[data-close-secret-allowlist]')||e.target===ad)){ad.close();return;}
});
document.addEventListener('click',async e=>{
 const p=e.target.closest('[data-schedule-pause],[data-schedule-resume]');
 if(p){const id=p.dataset.schedulePause||p.dataset.scheduleResume;p.disabled=true;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/schedules/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({enabled:!p.dataset.schedulePause})});notice(p.dataset.schedulePause?'Schedule paused.':'Schedule resumed.','success');await loadSchedules();}catch(err){notice(err.message);p.disabled=false;}return;}
 const del=e.target.closest('[data-schedule-remove]');
 if(del){if(!confirm('Remove this scheduled scan? Scans already done are kept.'))return;del.disabled=true;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/schedules/'+encodeURIComponent(del.dataset.scheduleRemove),{method:'DELETE'});notice('Schedule removed.','success');await loadSchedules();}catch(err){notice(err.message);del.disabled=false;}}
});
// ✏ Edit a schedule: checks, daily / weekly, day and hour.
function syncScheduleEdit(){const f=$('schedEditFrequency').value;$('schedEditWeekday').hidden=f!=='WEEKLY';$('schedEditHour').hidden=f==='ON_PUSH';$('schedEditPushHint').hidden=f!=='ON_PUSH';}
document.addEventListener('change',e=>{if(e.target.id==='schedEditFrequency')syncScheduleEdit();});
document.addEventListener('click',async e=>{
 const ed=e.target.closest('[data-schedule-edit]');
 if(ed){const x=scheduleList.find(i=>String(i.id)===ed.dataset.scheduleEdit);if(!x)return;const d=$('scheduleEditDialog');d.dataset.id=x.id;
  $('scheduleEditWhat').textContent=(x.repo_full_name||'')+' · '+scanTargetText({...x,commit_sha:null})+scanOptionsText(x.options);
  for(const c of document.querySelectorAll('input[name="schedEditCheck"]'))c.checked=(x.checks||[]).includes(c.value);
  $('schedEditFrequency').querySelector('[value=ON_PUSH]').disabled=x.target_type!=='BRANCH';
  $('schedEditFrequency').value=x.frequency;$('schedEditWeekday').value=String(x.weekday??1);$('schedEditHour').value=String(x.hour??2);syncScheduleEdit();
  $('scheduleEditError').hidden=true;openChildDialog('scheduleEditDialog','schedulesDialog');return;}
 const d=$('scheduleEditDialog');if(!d?.open)return;
 if(e.target.closest('[data-schedule-edit-cancel]')||e.target===d){d.close();return;}
 const save=e.target.closest('[data-schedule-edit-save]');
 if(save&&!save.disabled){save.disabled=true;$('scheduleEditError').hidden=true;
  const checks=[...document.querySelectorAll('input[name="schedEditCheck"]:checked')].map(c=>c.value);
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/schedules/'+encodeURIComponent(d.dataset.id),{method:'PUT',body:JSON.stringify({checks,frequency:$('schedEditFrequency').value,weekday:Number($('schedEditWeekday').value),hour:Number($('schedEditHour').value)})});
   const toPush=$('schedEditFrequency').value==='ON_PUSH'&&scheduleList.find(i=>String(i.id)===d.dataset.id)?.frequency!=='ON_PUSH';
   d.close();notice('Schedule changed.','success');await loadSchedules();if(toPush)openWebhook(d.dataset.id);}
  catch(err){$('scheduleEditError').textContent=err.message;$('scheduleEditError').hidden=false;}finally{save.disabled=false;}}
});
// 🔗 Webhook of an "On every push" schedule: the address and secret to paste in GitHub / GitLab, with the steps.
async function openWebhook(id){
 const d=$('webhookDialog');$('webhookBody').innerHTML='<div class="tn-muted">Loading…</div>';openChildDialog('webhookDialog','schedulesDialog');
 let w;try{w=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/schedules/'+encodeURIComponent(id)+'/webhook');}catch(err){$('webhookBody').innerHTML='<div class="text-danger small">'+esc(err.message)+'</div>';return;}
 const gl=String(w.provider).toLowerCase()==='gitlab';
 const steps=String(w.provider).toLowerCase()==='git'?['If your Git server supports push webhooks, add one that calls the webhook address above on every push (GitHub-style signature with the secret above).','If it does not, nothing is needed: TestNexus checks the branch for new commits every '+w.checkMinutes+' minutes.']
  :gl?['Open '+w.repo+' in GitLab → Settings → Webhooks → Add new webhook.','URL: paste the webhook address above.','Secret token: paste the secret above.','Trigger: tick Push events (branch filter: '+w.branch+', optional).','Click Add webhook, then Test → Push events.']
  :['Open '+w.repo+' in GitHub → Settings → Webhooks → Add webhook.','Payload URL: paste the webhook address above.','Content type: application/json.','Secret: paste the secret above.','Which events: Just the push event. Keep Active ticked, then Add webhook.'];
 $('webhookBody').innerHTML='<p class="tn-muted small mb-2">'+esc(w.repo+' · branch '+w.branch)+': every new commit pushed to this branch starts a scan.</p>'
  +'<label class="form-label" for="webhookUrl">Webhook address</label><div class="tn-copy-row"><input id="webhookUrl" class="form-control form-control-sm" readonly value="'+esc(w.url)+'"><button type="button" class="btn btn-sm btn-outline-secondary" data-copy="webhookUrl">Copy</button></div>'
  +'<label class="form-label mt-2" for="webhookSecret">Secret</label><div class="tn-copy-row"><input id="webhookSecret" class="form-control form-control-sm" type="password" readonly value="'+esc(w.secret)+'"><button type="button" class="btn btn-sm btn-outline-secondary" data-webhook-show>Show</button><button type="button" class="btn btn-sm btn-outline-secondary" data-copy="webhookSecret">Copy</button></div>'
  +'<div class="tn-muted small">Keep the secret private: only GitHub / GitLab and TestNexus need it.</div>'
  +'<span class="form-label d-block mt-2">Steps in '+(gl?'GitLab':String(w.provider).toLowerCase()==='git'?'your Git server':'GitHub')+'</span><ol class="tn-webhook-steps">'+steps.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ol>'
  +(w.relay?'<div class="tn-muted small mt-1">Sent through the smee.io relay (this server is local). '+(w.relay.connected?'<span class="tn-tag success">Relay connected</span>':'<span class="tn-tag warn">Relay not connected</span> '+esc(w.relay.error||''))+' If a webhook call is missed, TestNexus also checks the branch every '+esc(w.checkMinutes)+' minutes.</div>'
   :w.local?'<div class="tn-webhook-note">This server address is local ('+esc(w.url.split('/api/')[0])+'), so '+(gl?'GitLab':'GitHub')+' cannot reach it. Until it runs on a public address, TestNexus checks the branch every '+esc(w.checkMinutes)+' minutes instead and scans each new commit.</div>'
   :'<div class="tn-muted small mt-1">If a webhook call is missed, TestNexus also checks the branch every '+esc(w.checkMinutes)+' minutes.</div>')
  +(w.schedulerOn?'':'<div class="tn-webhook-note">Scheduled scans are turned off on this server, so no scan starts here.</div>')
  +'<div class="tn-muted small mt-2">'+(w.lastCallAt?'Last webhook call: '+esc(dateTime(w.lastCallAt)):'No webhook call received yet.')+(w.relay&&w.relay.secretMatched===false?' · the secret in '+(gl?'GitLab':'GitHub')+' does not match, but scans still start (TestNexus checks the branch itself).':'')+'</div>';
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-schedule-webhook]');if(b){openWebhook(b.dataset.scheduleWebhook);return;}
 const d=$('webhookDialog');if(!d?.open)return;
 if(e.target.closest('[data-webhook-close]')||e.target===d){d.close();return;}
 if(e.target.closest('[data-webhook-show]')){const i=$('webhookSecret'),show=i.type==='password';i.type=show?'text':'password';e.target.closest('[data-webhook-show]').textContent=show?'Hide':'Show';return;}
 const c=e.target.closest('[data-copy]');
 if(c){const v=$(c.dataset.copy)?.value||'';try{await navigator.clipboard.writeText(v);notice('Copied.','success');}catch{const i=$(c.dataset.copy);const t=i.type;i.type='text';i.select();document.execCommand('copy');i.type=t;notice('Copied.','success');}}
});
// ---- Source code → each GitHub / GitLab repository → Scan on push (GitHub Actions / GitLab CI/CD): keys the client's
// GitHub or GitLab uses to start a TestNexus code scan for pushes to chosen branches (and pull / merge requests) and get
// passed / warning / failed back. A key belongs to one repository and is shown once; the pipeline file can be copied any
// time. Everyone sees On / Off; only project managers create, change or revoke keys. ----
const CI_FAIL_ON=[['HIGH','Critical or High'],['CRITICAL','Critical only'],['MEDIUM','Medium or higher'],['NEVER','Never (warnings only)']];
const ciFailText=v=>(CI_FAIL_ON.find(x=>x[0]===v)||CI_FAIL_ON[0])[1];
let ciInfo=null;
async function loadCiInfo(){try{ciInfo=await api('/api/projects/'+encodeURIComponent(requireProject())+'/ci-keys');}catch{ciInfo=null;}return ciInfo;}
const ciLab=r=>r?.provider==='gitlab';
const ciOk=r=>!r?.provider||['github','gitlab'].includes(r.provider);
const ciTool=r=>ciLab(r)?'GitLab CI/CD':'GitHub Actions';
const ciHost=r=>ciLab(r)?'GitLab':'GitHub';
const ciReq=r=>ciLab(r)?'merge requests':'pull requests';
const ciFileName=r=>ciLab(r)?'.gitlab-ci.yml':'.github/workflows/testnexus.yml';
const ciBranches=(k,r)=>k?.push_branches?.length?k.push_branches:[r?.default_branch||'main'];
const ciStartsText=(k,r)=>'Push to '+ciBranches(k,r).join(', ')+(k?.scan_pull_requests===false?'':' · '+ciReq(r));
const ciKeysOf=id=>(ciInfo?.keys||[]).filter(k=>String(k.repository_id)===String(id));
const ciActive=id=>ciKeysOf(id).filter(k=>!k.revoked_at);
const ciRepo=id=>repoList.find(r=>String(r.id)===String(id));
function ciCell(r){
 if(!ciOk(r))return '<span class="tn-muted" title="Scan on push works with GitHub and GitLab repositories">—</span>';
 if(!ciInfo)return '<span class="tn-muted">—</span>';
 const on=ciActive(r.id);
 if(!on.length)return '<span class="tn-muted">Off</span>';
 return '<span class="tn-rpt-badge pass">On</span><div class="tn-muted small">'+(on.length===1?esc(ciStartsText(on[0],r)):on.length+' keys')+'</div>';
}
const ciIcon=(r,isPm)=>isPm&&ciOk(r)?actionIcon('zap','data-repo-ci="'+esc(r.id)+'"','Scan on push ('+ciTool(r)+') for '+r.repo_full_name):'';
function ciRepoLine(r){
 if(!r||!ciOk(r))return '';
 const on=ciActive(r.id),pm=ciInfo?.canManage;
 return '<span class="form-label d-block">Scan on push ('+ciTool(r)+')</span>'+(on.length?'<span class="tn-rpt-badge pass">On</span> <span class="tn-muted small">'+esc(on.length===1?ciStartsText(on[0],r):on.length+' keys')+'</span>':'<span class="tn-muted">Off</span>')
  +(pm?' <button type="button" class="btn btn-sm btn-outline-primary ms-2" data-repo-ci="'+esc(r.id)+'">'+(on.length?'Manage':'Set up')+'</button>':'');
}
// The shell part shared by both pipeline files (needs REPO, PR, SHA, BR): starts the scan (waits while another scan of
// the repository runs), waits for the result, prints the problems, then Passed = success, Warning = success with a
// warning (GitHub) / "passed with warnings" (GitLab, exit code 3), Failed or no result = failed job.
function ciScript(lab){
 const err=m=>lab?'echo "TestNexus: '+m+'"':'echo "::error::'+m+'"';
 return ['rm -f start.json result.json',
  'BODY=$(jq -n --arg repo "$REPO" --arg pr "$PR" --arg sha "$SHA" --arg br "$BR" \'{repository:$repo,pullRequest:$pr,commit:$sha,branch:$br}\')',
  '# Start the scan (waits while another scan of this repository is running)','for i in $(seq 1 40); do',
  '  CODE=$(curl -sS -o start.json -w \'%{http_code}\' -X POST "$TESTNEXUS_URL/api/ci/scans" -H "Authorization: Bearer ${TESTNEXUS_KEY:-}" -H \'Content-Type: application/json\' -d "$BODY" || echo 000)',
  '  [ "$CODE" = "202" ] && break','  if [ "$CODE" = "409" ] && jq -e .busy start.json >/dev/null 2>&1; then echo "Another scan is running, waiting..."; sleep 30; continue; fi',
  '  '+err('$(jq -r \'.reply // "TestNexus could not be reached"\' start.json 2>/dev/null || echo "TestNexus could not be reached")')+'; exit 1','done',
  '[ "$CODE" = "202" ] || { '+err('TestNexus stayed busy, try again later')+'; exit 1; }','STATUS_URL=$(jq -r .statusUrl start.json)','REPORT=$(jq -r .reportUrl start.json)','echo "TestNexus scan: $REPORT"',
  '# Wait for the result','for i in $(seq 1 140); do','  curl -sS "$STATUS_URL" -H "Authorization: Bearer ${TESTNEXUS_KEY:-}" -o result.json || true','  [ "$(jq -r .done result.json 2>/dev/null)" = "true" ] && break','  sleep 15','done',
  'jq -r \'.problems[]? | "\\(.severity)  \\(.title)  \\(.file // "")\\(if .line then ":\\(.line)" else "" end)"\' result.json 2>/dev/null',
  'MSG=$(jq -r \'.message // "The scan did not finish in time"\' result.json 2>/dev/null || echo "The scan did not finish in time")',
  ...(lab?[]:['echo "### TestNexus: $MSG" >> "$GITHUB_STEP_SUMMARY"; echo "[Open the scan in TestNexus]($REPORT)" >> "$GITHUB_STEP_SUMMARY"']),
  'RESULT=$(jq -r \'.result // "ERROR"\' result.json 2>/dev/null || echo ERROR)',
  'case "$RESULT" in PASSED) echo "$MSG";; WARNING) '+(lab?'echo "Warning: $MSG See $REPORT"; exit 3;;':'echo "::warning::$MSG See $REPORT";;')+' *) '+err('$MSG See $REPORT')+'; exit 1;; esac'];
}
// The same steps in Windows PowerShell (no curl / jq needed), for a GitHub runner on the client's own Windows computer.
const CI_PS=String.raw`$url = "$env:TESTNEXUS_URL".TrimEnd('/')
$h = @{ Authorization = "Bearer $env:TESTNEXUS_KEY" }
$br = if ($env:GITHUB_HEAD_REF) { $env:GITHUB_HEAD_REF } else { $env:GITHUB_REF_NAME }
$body = @{ repository = $env:GITHUB_REPOSITORY; pullRequest = "$env:PR"; commit = "$env:SHA"; branch = $br } | ConvertTo-Json
function Get-TnError($e) { $m = 'TestNexus could not be reached'; if ($e.ErrorDetails -and $e.ErrorDetails.Message) { try { $j = $e.ErrorDetails.Message | ConvertFrom-Json; if ($j.busy) { return 'busy' }; if ($j.reply) { $m = $j.reply } } catch {} }; return $m }
# Start the scan (waits while another scan of this repository is running)
$start = $null
for ($i = 0; $i -lt 40 -and -not $start; $i++) {
  try { $start = Invoke-RestMethod -Method Post -Uri "$url/api/ci/scans" -Headers $h -ContentType 'application/json' -Body $body -UseBasicParsing }
  catch { $m = Get-TnError $_; if ($m -eq 'busy') { Write-Host 'Another scan is running, waiting...'; Start-Sleep -Seconds 30 } else { Write-Host "::error::$m"; exit 1 } }
}
if (-not $start) { Write-Host '::error::TestNexus stayed busy, try again later'; exit 1 }
$report = $start.reportUrl
Write-Host "TestNexus scan: $report"
# Wait for the result
$res = $null
for ($i = 0; $i -lt 140; $i++) {
  try { $res = Invoke-RestMethod -Uri $start.statusUrl -Headers $h -UseBasicParsing } catch { $res = $null }
  if ($res -and $res.done) { break }
  Start-Sleep -Seconds 15
}
foreach ($p in @($res.problems)) { if ($p) { $where = if ($p.line) { "$($p.file):$($p.line)" } else { "$($p.file)" }; Write-Host "$($p.severity)  $($p.title)  $where" } }
$msg = if ($res -and $res.message) { $res.message } else { 'The scan did not finish in time' }
if ($env:GITHUB_STEP_SUMMARY) { [IO.File]::AppendAllText($env:GITHUB_STEP_SUMMARY, "### TestNexus: $msg" + [Environment]::NewLine + "[Open the scan in TestNexus]($report)" + [Environment]::NewLine, (New-Object Text.UTF8Encoding $false)) }
$result = if ($res -and $res.result) { $res.result } else { 'ERROR' }
switch ($result) { 'PASSED' { Write-Host $msg; exit 0 } 'WARNING' { Write-Host "::warning::$msg See $report"; exit 0 } default { Write-Host "::error::$msg See $report"; exit 1 } }`.split('\n');
// Where the GitHub job runs: GitHub's computers (needs TestNexus on a public address), or a runner on the client's own
// computer (it can reach a TestNexus that only that computer or its network sees). The choice is remembered per browser.
const CI_RUNS_ON=[['hosted',"GitHub's computers"],['windows','Own Windows computer'],['unix','Own Linux or Mac computer']];
// No choice made yet: on a TestNexus that only this computer can reach (localhost), GitHub's computers can never reach it,
// so the own-Windows-computer file is the default; on a public address GitHub's computers stay the default.
function ciRunsOn(){const v=localStorage.getItem('tnCiRunsOn');return CI_RUNS_ON.some(([x])=>x===v)?v:(ciInfo?.local?'windows':'hosted');}
// GitHub: .github/workflows/testnexus.yml. GitLab: .gitlab-ci.yml (or this job added to the existing file).
function ciWorkflow(r,k,runsOn='hosted'){
 const url=ciInfo?.baseUrl||location.origin,prs=k?.scan_pull_requests!==false,br=ciBranches(k,r);
 if(ciLab(r))return ['# TestNexus code scan on push (GitLab CI/CD). If the repository already has a .gitlab-ci.yml, add this job to it.','testnexus:','  image: alpine:3.20','  timeout: 40m',
  '  variables:','    TESTNEXUS_URL: "'+url+'"','  rules:',...(prs?['    - if: $CI_PIPELINE_SOURCE == "merge_request_event"']:[]),...br.map(b=>'    - if: $CI_COMMIT_BRANCH == "'+b+'"'),
  '  allow_failure:','    exit_codes: 3','  before_script:','    - apk add --no-cache curl jq','  script:','    - |',
  ...['set -u','REPO="$CI_PROJECT_PATH"; PR="${CI_MERGE_REQUEST_IID:-}"; SHA="$CI_COMMIT_SHA"; BR="${CI_MERGE_REQUEST_SOURCE_BRANCH_NAME:-${CI_COMMIT_BRANCH:-}}"',...ciScript(true)].map(l=>'      '+l),''].join('\n');
 const win=runsOn==='windows',own=runsOn!=='hosted';
 return [...(own?['# Runs on your own computer (GitHub self-hosted runner). Use only with a private repository.'+(win?'':' That computer needs curl and jq.')]:[]),
  'name: TestNexus code scan','on:',...(prs?['  pull_request:']:[]),'  push:','    branches: ['+br.join(', ')+']','jobs:','  testnexus:','    runs-on: '+(win?'[self-hosted, Windows]':own?'self-hosted':'ubuntu-latest'),'    timeout-minutes: 40','    steps:','      - name: TestNexus code scan',...(win?['        shell: powershell']:[]),'        env:',
  '          TESTNEXUS_URL: '+url,"          TESTNEXUS_KEY: ${{ secrets.TESTNEXUS_KEY }}",'          PR: ${{ github.event.pull_request.number }}','          SHA: ${{ github.event.pull_request.head.sha || github.sha }}','        run: |',
  ...(win?CI_PS:['set -u','REPO="$GITHUB_REPOSITORY"; BR="${GITHUB_HEAD_REF:-$GITHUB_REF_NAME}"',...ciScript(false)]).map(l=>'          '+l),''].join('\n');
}
// Steps 1-2-3 for GitHub / GitLab: the key (box + copy when just created), the workflow file as a file card
// (view / download / copy icons; the text wraps when shown, no sideways scroll), then what happens on push.
function ciRunsNote(v){
 return v==='hosted'?'GitHub\'s computers reach TestNexus only on a public address.'
  :'Needs GitHub\'s runner on that computer (<b>Settings → Actions → Runners</b>). <b>Private</b> repositories only'+(v==='unix'?'; needs curl and jq.':'.');
}
function ciRunsOnField(v){
 return '<div class="tn-ci-runs"><label class="form-label mb-0" for="ciRunsOn">Runs on</label><select id="ciRunsOn" class="form-select form-select-sm" aria-describedby="ciRunsNote">'+CI_RUNS_ON.map(([x,t])=>'<option value="'+x+'"'+(x===v?' selected':'')+'>'+esc(t)+'</option>').join('')+'</select><span class="tn-muted small" id="ciRunsNote">'+ciRunsNote(v)+'</span></div>';
}
let ciStepsCtx=null;
function ciSteps(r,k,secret){
 ciStepsCtx={r,k};
 const lab=ciLab(r),runsOn=lab?'hosted':ciRunsOn(),file=ciWorkflow(r,k,runsOn),fname=ciFileName(r),lines=file.split('\n').length-1;
 const step=(n,title,body)=>'<div class="tn-ci-step" data-step="'+n+'"><span class="tn-ci-num" aria-hidden="true">'+n+'</span><div class="tn-ci-stepbody"><div class="tn-ci-steptitle">'+title+'</div>'+body+'</div></div>';
 const keyPath=lab?'<b>Settings → CI/CD → Variables → Add variable</b>, key <code>TESTNEXUS_KEY</code>, tick <b>Mask variable</b>; untick <b>Protect variable</b> unless the branches are protected.'
  :'<b>Settings → Secrets and variables → Actions → New repository secret</b>, name <code>TESTNEXUS_KEY</code>.';
 const keyBox=secret?'<div class="tn-copy-row mt-1"><input id="ciKeySecret" class="form-control form-control-sm" readonly aria-label="Key" value="'+esc(secret)+'">'+actionIcon('copy','data-ci-copy="ciKeySecret"','Copy the key')+'</div>'
  :'<div class="tn-muted small mt-1">Use the key copied when it was created. Lost it? Revoke it and create a new key.</div>';
 const filePath=lab?'Add it to the repository as <code>.gitlab-ci.yml</code> (if it already has one, add the <code>testnexus</code> job to it).'
  :'<b>Add file → Create new file</b>, name <code>.github/workflows/testnexus.yml</code>, paste, commit.';
 const card='<div class="tn-ci-filecard"><svg class="tn-ci-fileicon" viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><text x="12" y="17.5" text-anchor="middle" font-size="5.5" font-weight="700" stroke="none" fill="currentColor">YML</text></svg>'
  +'<div class="tn-ci-filemeta"><strong>'+esc(fname.split('/').pop())+'</strong><div class="tn-muted small" id="ciFileLines">'+(lab?'Pipeline':'Workflow')+' file · '+lines+' lines</div></div>'
  +'<span class="tn-icon-actions">'+actionIcon('eye','data-ci-view aria-expanded="false" aria-controls="ciWorkflowView"','Show the file')+actionIcon('download','data-ci-download="'+esc(fname.split('/').pop())+'"','Download the file')+actionIcon('copy','data-ci-copy="ciWorkflowText"','Copy the file')+'</span></div>'
  +'<textarea id="ciWorkflowText" hidden readonly>'+esc(file)+'</textarea><pre id="ciWorkflowView" class="tn-ci-filetext" hidden>'+esc(file)+'</pre>';
 const pills='<div class="tn-ci-pills"><span class="tn-rpt-badge pass">Passed</span><span class="tn-rpt-badge med">'+(lab?'Passed with warnings':'Warning')+'</span><span class="tn-rpt-badge high">Failed</span></div>';
 const main=esc(r.default_branch||'main');
 const block=lab?'<b>Settings → Merge requests</b> → tick <b>Pipelines must succeed</b>; and <b>Settings → Repository → Protected branches</b> → <b>'+main+'</b> (and production): <b>Allowed to push: No one</b>, so changes come only through merge requests.'
  :'<b>Settings → Rules → Rulesets → New branch ruleset</b>: Enforcement <b>Active</b>, bypass list <b>empty</b>, target <b>'+main+'</b> (and production), tick <b>Require a pull request before merging</b> and <b>Require status checks to pass</b> → add <b>testnexus</b> → Create.'
  +'<div class="tn-ci-tip">On GitHub Free this works only on public repositories; private ones need GitHub Pro or Team.</div>';
 return '<div class="tn-ci-stepsbox">'
  +step(1,'Add the key in '+ciHost(r),'<div class="tn-ci-path">'+keyPath+'</div>'+keyBox)
  +step(2,'Add the '+(lab?'pipeline':'workflow')+' file in '+ciHost(r),'<div class="tn-ci-path">'+filePath+'</div>'+(lab?'':ciRunsOnField(runsOn))+card)
  +step(3,'Block merging until the problems are fixed','<div class="tn-ci-path">'+block+'</div>')
  +step(4,esc(ciStartsText(k,r)),'<div class="tn-ci-path">'+ciHost(r)+' runs TestNexus by itself and shows the result; the scan appears in Code scans. Failed locks the Merge button until the problems are fixed.</div>'+pills)
  +'</div><div class="tn-muted small mt-2 tn-ci-forknote">'+(lab?'Merge requests from forks do not get the variable, so they are not scanned.':'Pull requests from forks get no secrets in GitHub, so they are not scanned.')+'</div>';
}
function ciNotes(r){
 const n=[];
 if(ciInfo&&!ciInfo.scanningEnabled)n.push('Code scanning is not turned on in this server, so '+ciHost(r)+' cannot start scans yet.');
 if(ciInfo?.local)n.push('This TestNexus address ('+ciInfo.baseUrl+') works only on this computer. '+ciHost(r)+' can reach TestNexus only on a public address (set PUBLIC_BASE_URL on the server)'+(ciLab(r)?'.':', or with a runner on this computer (Runs on: Own Windows computer).'));
 return n.length?'<div class="tn-ci-note">'+n.map(esc).join('<br>')+'</div>':'';
}
// Status line at the top of the popup: On (active keys) or Off (no key yet).
function ciStatus(r,keys){
 const act=keys.filter(x=>!x.revoked_at).length;
 return '<div class="tn-ci-status"><span class="tn-muted small">Status</span> '+(act?'<span class="tn-rpt-badge pass">On</span> <span class="small">'+act+' active key'+(act===1?'':'s')+'</span>'
  :'<span class="tn-rpt-badge none">Off</span> <span class="small">No key yet. Create a key, then add it and the '+(ciLab(r)?'pipeline':'workflow')+' file in '+esc(ciHost(r))+'.</span>')+'</div>';
}
// One popup per repository: its keys (list), create / edit a key, the key once after creating, the workflow file.
function openCiDialog(mode,repoId,keyId){
 const d=$('ciKeyDialog'),r=ciRepo(repoId);if(!r)return;
 const k=(ciInfo?.keys||[]).find(x=>x.id===keyId);
 d.dataset.mode=mode;d.dataset.repoId=r.id;d.classList.remove('tn-ci-viewing');d.classList.toggle('tn-ci-wide',mode==='list');d.dataset.keyId=k?.id||'';
 const back='<div class="tn-reject-actions"><button type="button" class="btn btn-sm btn-primary" data-ci-back>Back</button></div>';
 if(mode==='list'){
  $('ciKeyTitle').textContent=ciTool(r)+': '+r.repo_full_name;
  const keys=ciKeysOf(r.id);
  $('ciKeyBody').innerHTML='<p class="tn-muted small mb-2">Pushes to the chosen branches (and '+ciReq(r)+', if ticked) start a TestNexus code scan; '+ciHost(r)+' shows passed, warning or failed with a link to the scan.</p>'+ciStatus(r,keys)+ciNotes(r)
   +(keys.length?'<div class="tn-scroll mt-2"><table class="table tn-table tn-ci-keys"><thead><tr><th>Key</th><th>Starts on</th><th>Fails when</th><th>Status</th><th>Actions</th></tr></thead><tbody>'+keys.map(x=>{const on=!x.revoked_at;
     return '<tr><td><strong>'+esc(x.name)+'</strong><div class="tn-muted small" title="'+esc('Created by '+(x.created_by_name||'—')+', '+dateTime(x.created_at))+'"><code>'+esc(x.key_prefix)+'…</code></div></td><td>'+esc(ciStartsText(x,r))+'</td><td>'+esc(ciFailText(x.fail_on))+'</td>'
      +'<td>'+(on?'<span class="tn-rpt-badge pass">Active</span>':'<span class="tn-muted" title="'+esc('Revoked '+dateTime(x.revoked_at)+(x.revoked_by_name?' by '+x.revoked_by_name:''))+'">Revoked</span>')+'<div class="tn-muted small">'+(x.last_used_at?'Used '+esc(dateTime(x.last_used_at)):'Not used yet')+'</div></td>'
      
      +'<td><span class="tn-icon-actions">'+actionIcon('eye','data-ci-file="'+esc(x.id)+'"',(ciLab(r)?'Pipeline':'Workflow')+' file for '+x.name)+(on?actionIcon('edit','data-ci-edit="'+esc(x.id)+'"','Edit '+x.name)+actionIcon('remove','data-ci-revoke="'+esc(x.id)+'"','Revoke '+x.name):actionIcon('remove','data-ci-delete="'+esc(x.id)+'"','Delete '+x.name+' from the list'))+'</span></td></tr>';}).join('')+'</tbody></table></div>'
    :'')
   +'<div class="tn-reject-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-ci-new>+ Create key</button><button type="button" class="btn btn-sm btn-primary" data-ci-close>Done</button></div>';
 }else if(mode==='file'){
  $('ciKeyTitle').textContent=(ciLab(r)?'Pipeline':'Workflow')+' file: '+(k?.name||r.repo_full_name);$('ciKeyBody').innerHTML=ciSteps(r,k)+back;
 }else{
  $('ciKeyTitle').textContent=(mode==='edit'?'Edit key: ':'Create key: ')+r.repo_full_name;
  $('ciKeyBody').innerHTML='<label class="form-label" for="ciKeyName">Name</label><input id="ciKeyName" class="form-control form-control-sm" maxlength="80" value="'+esc(k?.name||r.repo_full_name.split('/').pop())+'">'
   +'<label class="form-label mt-2" for="ciKeyBranches">Scan on push to branches</label><input id="ciKeyBranches" class="form-control form-control-sm" aria-describedby="ciKeyBranchesHint" placeholder="For example: uat, main" value="'+esc(ciBranches(k,r).join(', '))+'"><div class="tn-muted small" id="ciKeyBranchesHint">Any push to these branches starts a TestNexus scan. Separate names with commas.</div>'
   +'<label class="form-check mt-2"><input class="form-check-input" type="checkbox" id="ciKeyPrs"'+(k?.scan_pull_requests===false?'':' checked')+'> Also scan every '+(ciLab(r)?'merge request':'pull request')+'</label>'
   +'<label class="form-label mt-2" for="ciKeyFailOn">'+ciHost(r)+' shows failed when the scan finds</label><select id="ciKeyFailOn" class="form-select form-select-sm">'+CI_FAIL_ON.map(([v,t])=>'<option value="'+v+'"'+(v===(k?.fail_on||'HIGH')?' selected':'')+'>'+t+'</option>').join('')+'</select>'
   +'<div class="tn-muted small mt-1">Failed blocks the build. Problems below this give a warning: the build is allowed, fix them later. Problems rejected in Code scans (false positive or accepted risk) do not count.</div><div class="text-danger small mt-2" id="ciKeyError" role="alert"></div>'
   +'<div class="tn-reject-actions"><button type="button" class="btn btn-sm btn-outline-secondary" data-ci-back>Cancel</button><button type="button" class="btn btn-sm btn-primary" data-ci-save>'+(mode==='edit'?'Save':'Create key')+'</button></div>';
 }
 if(!d.open)d.showModal();
 ($('ciKeyName')||d.querySelector('button'))?.focus();
}
async function saveCiKey(btn){
 const d=$('ciKeyDialog'),r=ciRepo(d.dataset.repoId),name=$('ciKeyName').value.trim(),failOn=$('ciKeyFailOn').value,branches=$('ciKeyBranches').value.trim(),scanPullRequests=$('ciKeyPrs').checked;
 if(!name){$('ciKeyError').textContent='Enter a name for the key.';$('ciKeyName').focus();return;}
 if(!branches){$('ciKeyError').textContent='Enter at least one branch, for example uat.';$('ciKeyBranches').focus();return;}
 btn.disabled=true;
 try{
  const base='/api/projects/'+encodeURIComponent(requireProject())+'/ci-keys';
  if(d.dataset.mode==='edit'){await api(base+'/'+encodeURIComponent(d.dataset.keyId),{method:'PATCH',body:JSON.stringify({name,failOn,branches,scanPullRequests})});await ciRefresh();notice('Key saved.','success');openCiDialog('list',r.id);return;}
  const res=await api(base,{method:'POST',body:JSON.stringify({name,failOn,branches,scanPullRequests,repositoryId:r.id})});
  await ciRefresh();
  d.dataset.mode='created';$('ciKeyTitle').textContent='Key created: '+r.repo_full_name;
  $('ciKeyBody').innerHTML='<div class="tn-ci-once" role="status">Copy the key now. It is shown only this once; TestNexus keeps only a fingerprint of it.</div>'
   +ciSteps(r,res.key,res.secret)+'<div class="tn-reject-actions"><button type="button" class="btn btn-sm btn-primary" data-ci-back>Done</button></div>';
 }catch(err){if($('ciKeyError'))$('ciKeyError').textContent=err.message;else notice(err.message);}
 finally{btn.disabled=false;}
}
// After a change: the keys again and the repository table (its GitHub Actions column).
async function ciRefresh(){await loadCiInfo();if(state.view==='source')await loadRepos().catch(()=>{});}
// Closing the popup forgets a shown key in the page too.
$('ciKeyDialog')?.addEventListener('close',()=>{$('ciKeyBody').innerHTML='';});
document.addEventListener('click',async e=>{
 const open=e.target.closest('[data-repo-ci]');
 if(open){const m=bootstrap.Modal.getInstance($('repoModal'));if(m&&$('repoModal').classList.contains('show'))m.hide();await loadCiInfo();openCiDialog('list',open.dataset.repoCi);return;}
 const d=$('ciKeyDialog');if(!d?.open)return;
 const repoId=d.dataset.repoId;
 if(e.target.closest('[data-ci-close]')||e.target===d){d.close();return;}
 if(e.target.closest('[data-ci-back]')){openCiDialog('list',repoId);return;}
 if(e.target.closest('[data-ci-new]')){openCiDialog('create',repoId);return;}
 const fk=e.target.closest('[data-ci-file]');if(fk){openCiDialog('file',repoId,fk.dataset.ciFile);return;}
 const ed=e.target.closest('[data-ci-edit]');if(ed){openCiDialog('edit',repoId,ed.dataset.ciEdit);return;}
 const rv=e.target.closest('[data-ci-revoke]');
 if(rv){
  const k=(ciInfo?.keys||[]).find(x=>x.id===rv.dataset.ciRevoke);if(!k)return;
  if(!(await confirmDanger({title:'Revoke key?',message:'Revoke the key "'+k.name+'"?',note:'GitHub can no longer start scans with it; its pull request checks will fail until a new key is added in GitHub. Scans already done stay.',confirmLabel:'Revoke'})))return;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/ci-keys/'+encodeURIComponent(k.id),{method:'DELETE'});await ciRefresh();notice('Key revoked.','success');openCiDialog('list',repoId);}catch(err){notice(err.message);}
  return;
 }
 const dk=e.target.closest('[data-ci-delete]');
 if(dk){
  const k=(ciInfo?.keys||[]).find(x=>x.id===dk.dataset.ciDelete);if(!k)return;
  if(!(await confirmDanger({title:'Delete key?',message:'Delete the revoked key "'+k.name+'" from the list?',note:'It already does not work. The audit log keeps a record of it. Scans already done stay.',confirmLabel:'Delete'})))return;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/ci-keys/'+encodeURIComponent(k.id)+'/record',{method:'DELETE'});await ciRefresh();notice('Key deleted.','success');openCiDialog('list',repoId);}catch(err){notice(err.message);}
  return;
 }
 const sv=e.target.closest('[data-ci-save]');if(sv){saveCiKey(sv);return;}
 const vw=e.target.closest('[data-ci-view]');if(vw){const pre=$('ciWorkflowView'),show=pre.hidden;pre.hidden=!show;$('ciKeyDialog').classList.toggle('tn-ci-viewing',show);vw.setAttribute('aria-expanded',String(show));vw.setAttribute('aria-label',show?'Hide the file':'Show the file');vw.title=show?'Hide the file':'Show the file';return;}
 const dl=e.target.closest('[data-ci-download]');if(dl){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([$('ciWorkflowText').value],{type:'text/yaml'}));a.download=dl.dataset.ciDownload;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},0);return;}
 const c=e.target.closest('[data-ci-copy]');
 if(c){const el=$(c.dataset.ciCopy);try{await navigator.clipboard.writeText(el.value);}catch{el.select();document.execCommand('copy');}notice('Copied.','success');}
});
document.addEventListener('change',e=>{
 if(e.target.id!=='ciRunsOn'||!ciStepsCtx)return;
 const v=e.target.value;localStorage.setItem('tnCiRunsOn',v);
 const file=ciWorkflow(ciStepsCtx.r,ciStepsCtx.k,v);$('ciWorkflowText').value=file;$('ciWorkflowView').textContent=file;
 $('ciFileLines').textContent='Workflow file · '+(file.split('\n').length-1)+' lines';$('ciRunsNote').innerHTML=ciRunsNote(v);
});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&['ciKeyName','ciKeyBranches'].includes(e.target.id)){e.preventDefault();document.querySelector('[data-ci-save]')?.click();}});
// ---- Secret allowlist (Code scans tab): known test values and places the Secrets check skips ----
async function loadAllowlist(){
 let d;try{d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/secret-allowlist');}catch(err){$('allowlistRows').innerHTML='<tr><td colspan="5" class="tn-empty">'+esc(err.message)+'</td></tr>';return;}
 const canEdit=['PROJECT_MANAGER','QA'].includes(state.context?.projectRole),items=d.items||[];allowlistItems=items;
 $('allowlistCount').textContent=items.length;
 $('allowlistRows').innerHTML=items.map(x=>'<tr><td>'+(x.kind==='PATH'?'File or folder':'Known test value')+'</td><td><code>'+esc(x.pattern)+'</code></td><td>'+esc(x.reason)+'</td>'+createdCell(x.created_by_name,x.created_at)
  +'<td><span class="tn-icon-actions">'+(canEdit?actionIcon('edit','data-allowlist-edit="'+esc(x.id)+'"','Edit this entry')+actionIcon('remove','data-allowlist-remove="'+esc(x.id)+'"','Remove from the allowlist'):'<span class="tn-muted">—</span>')+'</span></td></tr>').join('')
  ||'<tr><td colspan="5" class="tn-empty">Nothing skipped. Add test folders or known test values that are not real secrets.</td></tr>';
}
let allowlistItems=[];
function allowlistHint(){const v=$('allowlistKind').value==='VALUE';$('allowlistPattern').placeholder=v?'^test-password-123$':'^test/fixtures/';$('allowlistHint').textContent=v?'A regular expression for a known NOT-secret test value, e.g. ^test-password-123$':'A regular expression on the file path, e.g. ^test/fixtures/ or ^docs/examples/';}
function closeAllowlist(){const d=$('allowlistDialog');if(d.open)d.close();}
document.addEventListener('change',e=>{if(e.target.id==='allowlistKind')allowlistHint();});
document.addEventListener('click',async e=>{
 const ed=e.target.closest('[data-allowlist-edit]');
 if(ed){const x=allowlistItems.find(i=>String(i.id)===ed.dataset.allowlistEdit);if(!x)return;
  $('allowlistDialog').dataset.editId=x.id;$('allowlistDialogTitle').textContent='Edit secret allowlist entry';$('allowlistSave').textContent='Save';
  $('allowlistKind').value=x.kind;allowlistHint();$('allowlistPattern').value=x.pattern;$('allowlistReason').value=x.reason;$('allowlistError').hidden=true;openChildDialog('allowlistDialog','secretAllowlistDialog');$('allowlistPattern').focus();return;}
 if(e.target.closest('#allowlistAdd')){delete $('allowlistDialog').dataset.editId;$('allowlistDialogTitle').textContent='Add to secret allowlist';$('allowlistSave').textContent='Add';$('allowlistKind').value='PATH';$('allowlistPattern').value='';$('allowlistReason').value='';$('allowlistError').hidden=true;allowlistHint();openChildDialog('allowlistDialog','secretAllowlistDialog');$('allowlistPattern').focus();return;}
 if(e.target.closest('[data-allowlist-cancel]')||e.target===$('allowlistDialog')){closeAllowlist();return;}
 const save=e.target.closest('[data-allowlist-save]');
 if(save&&!save.disabled){save.disabled=true;$('allowlistError').hidden=true;
  const editId=$('allowlistDialog').dataset.editId;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/secret-allowlist'+(editId?'/'+encodeURIComponent(editId):''),{method:editId?'PUT':'POST',body:JSON.stringify({kind:$('allowlistKind').value,pattern:$('allowlistPattern').value.trim(),reason:$('allowlistReason').value.trim()})});closeAllowlist();notice(editId?'Allowlist entry changed. It is used from the next scan.':'Added to the secret allowlist. It is used from the next scan.','success');await loadAllowlist();}
  catch(err){$('allowlistError').textContent=err.message;$('allowlistError').hidden=false;}finally{save.disabled=false;}return;}
 const rm=e.target.closest('[data-allowlist-remove]');
 if(rm){if(!confirm('Remove this from the secret allowlist? From the next scan its places are checked again.'))return;rm.disabled=true;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/secret-allowlist/'+encodeURIComponent(rm.dataset.allowlistRemove),{method:'DELETE'});notice('Removed from the secret allowlist.','success');await loadAllowlist();}catch(err){notice(err.message);rm.disabled=false;}}
});
function newScanError(m){const el=$('newScanError');el.textContent=m||'';el.classList.toggle('d-none',!m);}
async function loadNewScanTargets(){
 const repoId=$('newScanRepo').value,type=$('newScanType').value,input=$('newScanTarget'),hint=$('newScanHint');
 const repo=repoList.find(r=>String(r.id)===String(repoId));if(!repo)return;
 hint.textContent='Loading…';input.disabled=true;
 try{
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/repository-targets?type='+type+'&repoId='+encodeURIComponent(repoId));
  if(type!==$('newScanType').value||repoId!==$('newScanRepo').value)return; // changed while loading
  input.disabled=false;
  window.TNPick.attach(input,d.items,{value:type==='BRANCH'?(repo.default_branch||d.defaultBranch):'',showAllOnOpen:true});
  if(type!=='BRANCH'){input.value='';input.dataset.value='';}
  const openList=input.closest('.tn-pick')?.querySelector('.tn-pick-list');if(openList)openList.hidden=true;
  const pr=prWords(repo.provider);setPrOption($('newScanType'),repo.provider);
  input.placeholder=type==='PULL_REQUEST'?'Search '+pr.one:type==='COMMIT'?'Search commit':'Search branch';
  hint.textContent=type==='BRANCH'?'Default branch '+(repo.default_branch||'main')+' = the whole repository as it is now.':type==='PULL_REQUEST'?pr.Many+', open first.':'Recent commits of the default branch.';
 }catch(err){hint.textContent=err.message;}
}
document.addEventListener('click',e=>{
 if(!e.target.closest('#scanCreate'))return;
 if($('scanCreate').dataset.blocked){notice($('scanCreate').dataset.blocked);return;}
 $('newScanForm').reset();newScanError('');
 $('newScanRepo').innerHTML=repoList.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.repo_full_name)+'</option>').join('');
 $('newScanType').value='BRANCH';syncNewScanOptions();
 bootstrap.Modal.getOrCreateInstance($('newScanModal')).show();
 loadCheckStatus();
 loadNewScanTargets();
});
// Accessibility tab → Code scans: accessibility problems in the source code are found by the Code scans Accessibility check.
document.addEventListener('click',e=>{if(e.target.closest('[data-goto-code-a11y]'))show('scans');});
document.addEventListener('change',e=>{if(e.target.id==='newScanRepo'||e.target.id==='newScanType')loadNewScanTargets();if(['newScanType','newScanRepeat','newScanHistory'].includes(e.target.id)||e.target.name==='newScanScope')syncNewScanOptions();});
// Next to each check in + New scan: "ready", or "not available" (unticked and greyed out, reason on hover).
// The server only says which checks can run, never the scanner tool names.
async function loadCheckStatus(){
 const boxes=[...document.querySelectorAll('input[name="newScanCheck"]')];
 for(const b of boxes){const l=b.closest('label');let t=l.querySelector('.tn-check-status');if(!t){t=document.createElement('span');t.className='tn-check-status';l.appendChild(t);}t.className='tn-check-status';t.textContent='checking…';t.removeAttribute('title');b.disabled=false;l.classList.remove('tn-check-off');}
 let d;try{d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/check-status');}catch{for(const b of boxes)b.closest('label').querySelector('.tn-check-status').textContent='';return;}
 for(const b of boxes){
  const s=(d.checks||[]).find(c=>c.check===b.value),l=b.closest('label'),t=l.querySelector('.tn-check-status');
  if(!s){t.textContent='';continue;}
  if(s.ok){t.classList.add('ok');t.textContent='ready';if(s.note)t.title=s.note;}
  else{t.classList.add('off');t.textContent='not available on this server';t.title=s.note||'';b.checked=false;b.disabled=true;l.classList.add('tn-check-off');l.title=s.note||'';}
 }
}
// New scan options: the base field only for "only changed files"; hour / day only when repeating; a pull request cannot repeat.
function syncNewScanOptions(){
 const changed=document.querySelector('input[name="newScanScope"]:checked')?.value==='CHANGED',pr=$('newScanType').value==='PULL_REQUEST';
 $('newScanBase').disabled=!changed;if(!changed)$('newScanBase').value='';$('newScanBaseHint').hidden=!changed||!pr;
 $('newScanHistoryDepth').disabled=!$('newScanHistory').checked;
 const branch=$('newScanType').value==='BRANCH';
 const rep=$('newScanRepeat');rep.querySelector('[value=DAILY]').disabled=pr;rep.querySelector('[value=WEEKLY]').disabled=pr;rep.querySelector('[value=ON_PUSH]').disabled=!branch;
 if(pr||(!branch&&rep.value==='ON_PUSH'))rep.value='ONCE';
 $('newScanHour').hidden=['ONCE','ON_PUSH'].includes(rep.value);$('newScanWeekday').hidden=rep.value!=='WEEKLY';$('newScanRepeatHint').hidden=rep.value==='ONCE';
 $('newScanRepeatHint').textContent=rep.value==='ON_PUSH'?'Starts now, then again on every new commit pushed to this branch (GitHub / GitLab webhook; the branch is also checked every few minutes).':'Starts now, then repeats at the chosen time (server time). Branches and commits only.';
}
document.addEventListener('submit',async e=>{
 if(e.target.id!=='newScanForm')return;e.preventDefault();newScanError('');
 const type=$('newScanType').value,target=window.TNPick.value($('newScanTarget'));
 const checks=[...document.querySelectorAll('input[name="newScanCheck"]:checked')].map(c=>c.value);
 const prRepo=repoList.find(r=>String(r.id)===String($('newScanRepo').value));
 if(target===null||(!target&&type!=='BRANCH')){newScanError('Choose a '+(type==='PULL_REQUEST'?prWords(prRepo?.provider).one:type==='COMMIT'?'commit':'branch')+' from the list.');return;}
 if(!checks.length){newScanError('Tick at least one check.');return;}
 const repo=repoList.find(r=>String(r.id)===String($('newScanRepo').value));
 const options={};
 if($('newScanHistory').checked){options.history=true;options.historyDepth=Number($('newScanHistoryDepth').value||200);}
 if(document.querySelector('input[name="newScanScope"]:checked')?.value==='CHANGED'){options.scope='CHANGED';options.base=$('newScanBase').value.trim();if(!options.base&&type!=='PULL_REQUEST'){newScanError('Write the base branch or commit to compare with.');return;}}
 const repeat=$('newScanRepeat').value;
 const btn=$('newScanStart');btn.disabled=true;btn.title='Starting…';
 try{
  const scanTarget=target||repo.default_branch||'main';
  // Repeat: save the schedule first (a wrong choice stops here), then start the first scan now.
  let made=null;
  if(repeat!=='ONCE')made=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/schedules',{method:'POST',body:JSON.stringify({repositoryId:repo.id,targetType:type,target:scanTarget,checks,options,frequency:repeat,hour:Number($('newScanHour').value),weekday:Number($('newScanWeekday').value)})});
  await startScan({repositoryId:repo.id,targetType:type,target:scanTarget,checks,options},repo.repo_full_name);
  bootstrap.Modal.getOrCreateInstance($('newScanModal')).hide();
  await loadScansTab();
  // On every push: show the webhook address and secret to add in GitHub / GitLab (inside Schedules).
  if(made?.onPush){await loadSchedules().catch(()=>{});const sd=$('schedulesDialog');if(!sd.open)sd.showModal();openWebhook(made.id);}
 }catch(err){newScanError(err.message);}finally{btn.disabled=false;btn.title='Start scan';}
});
// AI learning tab: Local (this project's learnings) or Global (shared by all projects).
function renderLearning(list){
 // The Local / Global switch sits right after the search box and the column filter.
 const toggle=$('learningScopeToggle'),toolbar=document.querySelector('.tn-table-filters[data-table-key="repairMemoryList"]'),row=toolbar?.querySelector('.tn-table-filters-main')||toolbar;
 if(toggle&&row&&toggle.parentElement!==row)row.append(toggle);
 const global=state.learningView==='global',canEdit=['PROJECT_MANAGER','QA'].includes(state.context?.projectRole);
 $('repairMemoryList').innerHTML=list.map(r=>{
  const own=String(r.project_id)===String(state.projectId),isGlobal=r.scope==='GLOBAL';
  const scope='<span class="tn-scope '+(isGlobal?'global':'project')+'">'+(isGlobal?'Global':'Local')+'</span>'+(global&&!own&&r.project_name?'<div class="tn-muted">from '+esc(r.project_name)+'</div>':'');
  // Same icon buttons as the other tables: 🌐 Make global / 🏠 Make local.
  const action=own&&canEdit?'<span class="tn-icon-actions">'+actionIcon(isGlobal?'home':'globe','data-learning-scope="'+esc(r.id)+'" data-to="'+(isGlobal?'PROJECT':'GLOBAL')+'"',isGlobal?'Make local: only this project can see this learning':'Make global: all projects can see this learning')+'</span>':'<span class="tn-muted">—</span>';
  return '<tr><td><strong>'+esc(r.recommendation?.title||'Recommended improvement')+'</strong><div class="tn-muted">'+esc(r.recommendation?.summary||'Review this improvement before use.')+'</div></td><td>'+esc(r.page_path||'—')+'</td><td>'+scope+'</td><td data-sort="'+esc(r.verified_at||'')+'">'+esc(dateTime(r.verified_at))+'</td><td>'+esc(r.success_count??0)+'</td>'+createdCell(r.created_by_name,r.created_at)+updatedCell(r.updated_by_name,r.updated_at,r.created_by_name,r.created_at)+'<td>'+action+'</td></tr>';
 }).join('')||'<tr><td colspan="8" class="tn-empty">'+(global?'No global learnings yet. A learning becomes global when someone marks it "Make global".':'No local learnings for this project yet. They appear after a repaired test passes its re-run.')+'</td></tr>';
}
document.addEventListener('click',async e=>{
 const v=e.target.closest('[data-learning-view]');
 if(v){state.learningView=v.dataset.learningView;for(const b of document.querySelectorAll('[data-learning-view]'))b.setAttribute('aria-checked',String(b===v));loadInventory().catch(err=>notice(err.message));return;}
 const b=e.target.closest('[data-learning-scope]');if(!b)return;
 try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/repair-memory/'+encodeURIComponent(b.dataset.learningScope)+'/scope',{method:'PATCH',body:JSON.stringify({scope:b.dataset.to})});notice(b.dataset.to==='GLOBAL'?'Learning is now global: all projects can see it.':'Learning is now local: only this project can see it.','success');await loadInventory();}
 catch(err){notice(err.message);}
});
function priorityTag(p){
 const x=String(p||'').trim().toUpperCase();
 if(!x)return '<span class="tn-muted">—</span>';
 const level={CRITICAL:'critical',HIGH:'high',MEDIUM:'medium',LOW:'low'}[x]||'medium';
 return '<span class="tn-priority '+level+'" data-sort-value="'+({critical:4,high:3,medium:2,low:1}[level])+'">'+esc(x.charAt(0)+x.slice(1).toLowerCase())+'</span>';
}
// "Created" and "Last updated" cells: person + date, the same on every table.
// Who last changed a row is only known when it was saved; if a row was never changed after it was
// created (same timestamps), its creator is also its last editor. Otherwise "Not recorded".
function createdCell(name,at){return '<td data-sort="'+esc(at||'')+'">'+personCell(name,at)+'</td>';}
function updatedCell(name,at,creatorName,createdAt){
 const unchanged=at&&createdAt&&Math.abs(new Date(at)-new Date(createdAt))<2000;
 return '<td data-sort="'+esc(at||createdAt||'')+'">'+personCell(name||(unchanged?creatorName:''),at||createdAt)+'</td>';
}
// Small person line: avatar circle + name (used for Created by / Last updated).
// How a test case was made: AI (generated, AI one-case, or AI then edited) or Manual (written by a person).
// Failed tests as tasks: labels used in the Tasks tab, the task popup and the Teams page.
const WORK_TYPE_LABELS={DEFECT_FIX:'Defect fix',TEST_REVIEW:'Test review',INVESTIGATION:'Investigation',RETEST:'Retest',SECURITY_REMEDIATION:'Security fix',MANUAL_TEST:'Manual test',GENERAL:'General'};
const workTypeLabel=v=>WORK_TYPE_LABELS[String(v||'').toUpperCase()]||String(v||'—');
const catLabel=x=>/^(ui|api)$/i.test(String(x||''))?String(x).toUpperCase():x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—';
const ROLE_NAMES={DEVELOPER:'Developer',QA:'QA',PROJECT_MANAGER:'Project Manager',VIEWER:'Viewer'};
const TASK_STATUS_LABELS={PENDING:'Pending',IN_PROGRESS:'In progress',ON_HOLD:'On hold',READY_FOR_RETEST:'Ready for retest',COMPLETED:'Completed',CANCELLED:'Cancelled'};
const taskNo=n=>n?'T-'+String(n).padStart(4,'0'):'—';
const hoursText=m=>{m=Number(m||0);if(!m)return '—';const h=Math.floor(m/60),r=m%60;return (h?h+' h':'')+(h&&r?' ':'')+(r?r+' min':'');};
// The open task made from this failed test case (if any).
function failureTaskFor(sessionId,caseId){return (state.tasks||[]).find(t=>t.origin==='FAILED_TEST'&&!t.deleted_at&&t.session_id===sessionId&&t.external_case_id===caseId&&!['COMPLETED','CANCELLED'].includes(t.status))||null;}
function taskChip(t){return t?'<button type="button" class="tn-task-chip" data-task="'+esc(t.id)+'" title="Open the task for this failure · '+esc((t.team_name||'No team')+' · '+(t.assigned_to_name||'Not assigned'))+'">Task · '+esc(TASK_STATUS_LABELS[t.status]||t.status)+'</button>':'';}
function sourceTag(src){const v=String(src||'');if(!v)return '<span class="tn-muted">—</span>';return /^ai/i.test(v)?'<span class="tn-src tn-src-ai" title="'+esc(v)+'">🤖 AI</span>':'<span class="tn-src tn-src-manual" title="'+esc(v)+'">✍ Manual</span>';}
// Small role tag after a person's name: Admin, PM, QA or Dev (the same colors as the Users page).
const ROLE_TAGS={ADMIN:['Admin','ADMIN'],MANAGER:['PM','PROJECT_MANAGER'],QA:['QA','QA'],DEV:['Dev','DEVELOPER']};
function roleTag(name){
 const t=ROLE_TAGS[(state.roleTags||{})[String(name||'').trim().toLowerCase()]];
 return t?' <span class="tn-role-chip tn-role-mini role-'+t[1]+'">'+t[0]+'</span>':'';
}
function personCell(name,when){
 return '<span class="tn-who">'+(name?esc(name)+roleTag(name):'<span class="tn-muted">Not recorded</span>')+'</span><div class="tn-when">'+esc(dateTime(when))+'</div>';
}
function statusTag(s){const x=String(s||'PENDING');const c=x==='COMPLETED'?'success':x==='ON_HOLD'?'warn':x==='PENDING'?'':'danger';return '<span class="tn-tag '+c+'">'+esc(x.replaceAll('_',' '))+'</span>';}
const detailViews=new Set(['details','stories','inventory','audit','learning','executions','tasks','team','attachments','environments','apis','api','source','jira','scans','scan','run','security','secreport','a11y','a11yreport']);
const regularViews=new Set(['overview','projects','reports','users','teams']);
function show(view,historyMode='push'){
 if(!regularViews.has(view)&&!detailViews.has(view))view='projects';
 if(detailViews.has(view)&&(!state.projectId||!state.context))view='projects';
 state.view=view;
 const inDetails=detailViews.has(view);
 document.querySelectorAll('.tn-view').forEach(el=>el.classList.toggle('active',el.id==='view-'+(view==='executions'?'reports':view)));
 $('projectDetailTabs').classList.toggle('d-none',!inDetails);
 document.querySelectorAll('[data-view]').forEach(el=>{
  const tab=!!el.closest('#projectDetailTabs');
  const active=el.dataset.view===view||(view==='run'&&el.dataset.view==='executions')||(view==='api'&&el.dataset.view==='apis')||(view==='scan'&&el.dataset.view==='scans')||(view==='secreport'&&el.dataset.view==='security')||(view==='a11yreport'&&el.dataset.view==='a11y')||(!tab&&inDetails&&el.dataset.view==='projects'&&!!el.closest('.tn-top'));
  el.classList.toggle('active',active);
  if(tab){el.setAttribute('aria-selected',String(active));el.tabIndex=active?0:-1;}
  else if(active)el.setAttribute('aria-current','page');
  else el.removeAttribute('aria-current');
 });
 const labels={teams:'Teams',run:'Run details',secreport:'Security report',a11yreport:'Accessibility report',scan:'Scan details',environments:'Project environments',apis:'Project APIs',api:'API endpoints',source:'Project source code',jira:'Project Jira',scans:'Project code scans',security:'Project security findings',overview:'Home',projects:'Projects',users:'Administration',details:'Project context & scope',stories:'Project stories',tasks:'Project tasks',reports:'Test reports & evidence',executions:'Project runs & reports',inventory:'Project test cases',audit:'Project audit',learning:'Project AI learning',team:'Project team',attachments:'Project attachments'};
 const project=state.context?.project;
 if(inDetails&&project){
  // Project pages: the project's name is the title, with its key facts underneath.
  const manager=(state.context.members||[]).find(m=>m.project_role==='PROJECT_MANAGER');
  const facts=[project.reference_no?'Reference '+project.reference_no:'',(project.start_date||project.end_date)?'Dates '+date(project.start_date)+' – '+date(project.end_date):''].filter(Boolean);
  $('pageTitle').textContent=project.name||'Project';
  // Manager shown as a profile circle + name (role is on the Team card), followed by the project's key facts.
  const managerHtml=manager?'<span class="tn-head-person"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(manager.display_name||manager.email))+'</span><span><strong>'+esc(manager.display_name||manager.email)+'</strong></span></span>':'';
  $('pageSubtitle').innerHTML=managerHtml+(facts.length?'<span class="tn-head-facts">'+esc(facts.join('  ·  '))+'</span>':'')||'Project workspace';
  // Breadcrumb uses exactly the active tab's name, so they always match.
 const tabName=document.querySelector('#projectDetailTabs [data-view="'+(view==='executions'?'executions':view)+'"]')?.textContent.trim();
 const section=tabName||String(labels[view]||'').replace(/^Project /,'');
  $('breadcrumb').innerHTML='<a href="/workspace.html#projects">Projects</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'details'))+'">'+esc(project.name||project.reference_no||'Project')+'</a><span aria-hidden="true">›</span><span aria-current="page">'+esc(section.charAt(0).toUpperCase()+section.slice(1))+'</span>';
 }else{
  $('pageTitle').textContent=labels[view]||'TestNexus';
  if(view==='overview')$('pageTitle').textContent=greeting();
 $('pageSubtitle').textContent=view==='teams'?'Teams for the whole company, assigned to projects':view==='users'?'':view==='overview'?'Here is how your projects are doing.':view==='projects'?'Open a project to see its details, environments and test results, or start testing directly':'Execution results and reports';
  $('breadcrumb').textContent='Project workspace';
 }
 $('pageSubtitle').hidden=!$('pageSubtitle').textContent.trim();
 clearNotice();
 if((view==='inventory'||view==='audit'||view==='learning')&&state.projectId)loadInventory().catch(e=>notice(e.message));
 if(view==='users'){loadUsers().catch(e=>notice(e.message));window.loadMcpAdmin?.();}
 if(view==='source'&&state.projectId)loadRepos().catch(()=>{});
 if(view==='apis'&&state.projectId)loadApis().catch(e=>notice(e.message));
 if(view==='api'&&state.projectId)loadApiPage().catch(e=>notice(e.message));
 if(view==='scans'&&state.projectId)loadScansTab().catch(()=>{});
 if(view==='security'&&state.projectId)loadSecurityTab().catch(e=>notice(e.message));
 if((view==='stories'||view==='tasks'||view==='jira')&&state.projectId)loadJira();
 if(view==='a11y'&&state.projectId)loadA11yTab().catch(e=>notice(e.message));
 if(view==='secreport'&&state.projectId)openSecReport();
 if(view==='a11yreport'&&state.projectId)openA11yReport();
 if(view==='team'&&state.projectId)loadTeams().catch(e=>notice(e.message));
 if(view==='teams')loadCompanyTeams().catch(e=>notice(e.message));
 if(view==='environments'&&state.projectId)loadEnvironments().catch(e=>notice(e.message));
 if(view==='run'&&state.projectId)loadRunPage().catch(e=>notice(e.message));
 if(view==='scan'&&state.projectId)loadScanPage().catch(e=>notice(e.message));
 const startCardShown=view==='details'&&$('projectStartCard')&&!$('projectStartCard').hidden;
 // Start Testing lives only on Context & scope (its card there); the header button is a fallback for when that card is hidden.
 for(const el of document.querySelectorAll('.tn-page-actions [data-start-project]'))el.hidden=view!=='details'||startCardShown;
 const path=inDetails?(view==='api'&&state.apiId?'/workspace.html?projectId='+encodeURIComponent(state.projectId)+'&apiId='+encodeURIComponent(state.apiId)+'#api':view==='run'&&state.runId?'/workspace.html?projectId='+encodeURIComponent(state.projectId)+'&runId='+encodeURIComponent(state.runId)+'#run':view==='scan'&&state.scanId?'/workspace.html?projectId='+encodeURIComponent(state.projectId)+'&scanId='+encodeURIComponent(state.scanId)+(state.scanAttempt?'&attempt='+encodeURIComponent(state.scanAttempt):'')+'#scan':projectRoute(state.projectId,view)):'/workspace.html#'+view;
 if(historyMode!=='none'&&window.location.pathname+window.location.search+window.location.hash!==path){
  if(historyMode==='replace')window.history.replaceState(null,'',path);
  else window.history.pushState(null,'',path);
 }
}
async function openProject(id,section='details',historyMode='push'){
 const selected=state.projects.find(p=>String(p.id)===String(id));
 if(!selected)throw Error('This project is not available to your account.');
 if(String(state.projectId)!==String(id)||String(state.context?.project?.id)!==String(id)){
  closeTask();
  state.projectId=String(id);
  $('projectPicker').value=state.projectId;
  await loadWorkspace();
 }
 localStorage.setItem('testnexus:currentProject',state.projectId);
 show(section,historyMode);
}
async function routeFromUrl(){
 const requested=new URLSearchParams(window.location.search).get('projectId');
 state.runId=new URLSearchParams(window.location.search).get('runId')||state.runId||'';
 state.apiId=new URLSearchParams(window.location.search).get('apiId')||state.apiId||'';
 state.scanId=new URLSearchParams(window.location.search).get('scanId')||state.scanId||'';
 state.scanAttempt=Number(new URLSearchParams(window.location.search).get('attempt'))||null;
 const fragment=window.location.hash.replace('#','');
 const view=fragment||(requested?'details':'projects');
 if(detailViews.has(view)||requested&&(!fragment||fragment==='details')){
  if(!requested||!state.projects.some(p=>String(p.id)===String(requested))){
   show('projects','replace');
   notice('Open a project using its View action to access project details.','warning');
   return;
  }
  try{await openProject(requested,detailViews.has(view)?view:'details',fragment?'none':'replace');}
  catch(error){show('projects','replace');notice('Unable to open this project: '+error.message); }
 }else{
  show(regularViews.has(view)?view:'projects',fragment?'none':'replace');
 }
}
function requireProject(){if(!state.projectId)throw Error('Select or create a project first.');return state.projectId;}
async function loadProjects(){
 const d=await api('/api/projects');state.projects=d.projects||[];
 const picker=$('projectPicker'),prior=new URLSearchParams(window.location.search).get('projectId')||state.projectId||localStorage.getItem('testnexus:currentProject')||'';
 if(!state.projects.some(p=>p.id===prior))state.projectId=state.projects[0]?.id||'';else state.projectId=prior;
 picker.innerHTML='<option value="">Select project</option>'+state.projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');
 picker.value=state.projectId;
 localStorage.setItem('testnexus:currentProject',state.projectId);
 $('projectsBody').innerHTML=state.projects.map(projectRow).join('')||'<tr><td colspan="9" class="tn-empty">No projects yet. Create your first project.</td></tr>';
 renderHome();
 let loaded=false,lastError=null;
 const ordered=[state.projectId,...state.projects.map(p=>p.id)].filter((v,i,a)=>v&&a.indexOf(v)===i);
 for(const candidate of ordered){state.projectId=candidate;try{await loadWorkspace();loaded=true;break;}catch(e){lastError=e;}}
 if(!loaded&&lastError)throw lastError;
 picker.value=state.projectId;
 localStorage.setItem('testnexus:currentProject',state.projectId);
}
async function loadWorkspace(){
 const pid=state.projectId; $('workspaceLoading').classList.remove('d-none');document.querySelector('.tn-container').setAttribute('aria-busy','true');state.context=null;state.tasks=[];state.evidence=[];
 if(!pid){['statStories','statRuns','statTasks','statDocs'].forEach(id=>$(id).textContent='0');$('workspaceLoading').classList.add('d-none');document.querySelector('.tn-container').removeAttribute('aria-busy');return;}
 try{const results=await Promise.allSettled([api('/api/projects/'+encodeURIComponent(pid)+'/workspace'),api('/api/projects/'+encodeURIComponent(pid)+'/work-items'),api('/api/projects/'+encodeURIComponent(pid)+'/evidence')]);
 if(results[0].status!=='fulfilled')throw results[0].reason;
 state.context=results[0].value;
 state.tasks=results[1].status==='fulfilled'?results[1].value.workItems||[]:[];
 state.evidence=results[2].status==='fulfilled'?results[2].value.results||[]:[];
 renderAll();
 if(['stories','tasks','jira'].includes(state.view))loadJira();
 try{await loadWorkflow();}catch(err){console.warn('Project workflow settings unavailable:',err.message);}
 if(results[1].status!=='fulfilled'||results[2].status!=='fulfilled')notice('Some project data could not be loaded. Check your access and database configuration.','warning');
 }finally{$('workspaceLoading').classList.add('d-none');document.querySelector('.tn-container').removeAttribute('aria-busy');}
}
function applyRoleUI(){
 const globalManager=String(state.user?.role||'').toUpperCase()==='ADMIN'; // Admin: users, teams, new projects
 const projectManager=state.context?.projectRole==='PROJECT_MANAGER';
 const canReview=projectManager||state.context?.projectRole==='QA';
 window.testnexusWorkspaceRole={platformManager:globalManager,projectManager,canReview};
 const toggles=[['newProjectForm',globalManager],['memberForm',projectManager],['userForm',globalManager],['environmentForm',projectManager],['newTaskForm',canReview],['storyForm',canReview]];
 if($('navUsers'))$('navUsers').hidden=!globalManager; // Users: Admin only
 if($('navTeams'))$('navTeams').hidden=!globalManager; // Teams: Admin only
 for(const [id,allowed] of [['openAssignMember',projectManager],['openManageTeams',projectManager],['teamCreateForm',globalManager]])if($(id))$(id).hidden=!allowed;
 for(const [id,allowed] of toggles){const form=$(id);if(!form)continue;form.querySelectorAll('input,select,textarea,button').forEach(el=>{el.disabled=!allowed;});if(['newProjectForm','memberForm','userForm'].includes(id))form.hidden=!allowed;}
 $('editProfile').disabled=!projectManager;
 if($('addScope'))$('addScope').hidden=!projectManager;
 for(const [zoneId,inputId] of [['detailDrop','detailFiles']]){
  $(zoneId).setAttribute('aria-disabled',String(!canReview));
  $(zoneId).tabIndex=canReview?0:-1;
  $(inputId).disabled=!canReview;
 }
 if($('projectStartCard'))$('projectStartCard').hidden=!canReview;
 $('projectRunAll').disabled=!canReview;
 if(!canReview)$('batchRetest').disabled=true;
 window.TNTableControls?.refresh();
}
function renderAll(){renderOverview();renderStoryList();renderTasks();renderReports();renderTeam();applyRoleUI();}
function renderOverview(){
 const c=state.context,p=c.project;
 $('statStories').textContent=c.stories.length;$('statRuns').textContent=c.runs.length;
 $('statTasks').textContent=state.tasks.filter(t=>!t.deleted_at&&!['COMPLETED','CANCELLED'].includes(t.status)).length;
 $('statDocs').textContent=c.documents.length;$('profileName').textContent=p.name;$('profileReference').textContent='Reference No. '+(p.reference_no||'—');
 $('profileScope').innerHTML='<strong>Objectives</strong><div>'+display(p.objectives)+'</div><strong class="d-block mt-2">In scope</strong><div>'+display(p.scope_in)+'</div>';
 $('profileAcceptance').innerHTML='<strong>Excluded</strong><div>'+display(p.scope_out)+'</div><strong class="d-block mt-2">Acceptance</strong><div>'+display(p.acceptance_criteria)+'</div>';
 $('profileRules').innerHTML=display(p.business_rules);
 const noScope=![p.objectives,p.scope_in,p.scope_out,p.acceptance_criteria,p.business_rules].some(v=>String(v||'').trim());
 $('profileScopeGrid').classList.toggle('d-none',noScope);$('profileScopeEmpty').classList.toggle('d-none',!noScope);
 $('profileMeta').innerHTML='<div class="tn-kv"><span>Target URL</span><span>'+display(p.target_url)+'</span></div><div class="tn-kv"><span>Technology</span><span>'+display(p.technology_stack)+'</span></div>'+(p.start_date||p.end_date?'<div class="tn-kv"><span>Dates</span><span>'+date(p.start_date)+' – '+date(p.end_date)+'</span></div>':'')+'<div class="tn-kv"><span>Reference</span><span>'+display(p.reference_no)+'</span></div>';
 const latest=c.runs[0]||null;const pending=state.tasks.filter(t=>!t.deleted_at&&t.status==='READY_FOR_RETEST').length;const successes=c.runs.reduce((n,r)=>n+Number(r.passed||0),0),failures=c.runs.reduce((n,r)=>n+Number(r.failed||0),0);const rate=successes+failures?Math.round(100*successes/(successes+failures))+'%':'—';$('overviewHealth').innerHTML='<div class="tn-health-chip"><strong>'+rate+'</strong>Recorded pass rate</div><div class="tn-health-chip"><strong>'+pending+'</strong>Ready for retest</div><div class="tn-health-chip"><strong>'+(latest?'#'+esc(latest.run_number):'—')+'</strong>Latest run</div><div class="tn-health-chip"><strong>'+c.environments.length+'</strong>Environments</div>';
 if($('statRate'))$('statRate').textContent=rate;
 if($('statRetest'))$('statRetest').textContent=pending;
 $('environmentList').innerHTML=c.environments.map(e=>'<div class="tn-kv"><span>'+esc(e.name)+(e.is_default?' ★':'')+'</span><span>'+esc(e.base_url)+'</span></div>').join('')||'<div class="tn-muted">No environment configured yet.</div>';
 renderDetailEnvironments(c);renderStartCard(c);renderRecentRuns(c);
 if($('docCount'))$('docCount').textContent=c.documents.length;$('detailDocumentsList').innerHTML=c.documents.map(d=>'<tr><td><strong>'+esc(d.filename)+'</strong></td><td>'+categoryTag(d.category)+'</td><td>'+Math.ceil(d.file_size/1024)+' KB</td>'+createdCell(d.uploaded_by_name,d.created_at)+'<td><span class="tn-icon-actions">'+actionIcon('eye','data-preview-doc="'+esc(d.id)+'"','Preview '+d.filename)+actionIcon('download','data-doc="'+esc(d.id)+'"','Download '+d.filename)+(state.context?.projectRole==='PROJECT_MANAGER'?actionIcon('remove','data-delete-doc="'+esc(d.id)+'"','Delete '+d.filename):'')+'</span></td></tr>').join('')||'<tr><td colspan="5" class="tn-empty">No project attachments yet. Use + Upload documents.</td></tr>';
}
function renderStoryList(){
 const c=state.context;
 // Opened with ?editStory=<id> (Edit story on the API testing page): open that story in the editor once.
 {const want=new URLSearchParams(location.search).get('editStory');if(want&&!state.editStoryOpened){state.editStoryOpened=true;setTimeout(()=>selectStory(want));}}
 $('storyList').innerHTML=c.stories.map(x=>'<tr><td><strong>'+esc(x.title)+'</strong>'+jiraStoryRef(x)+storyTypeTags(x)+'</td><td data-sort="'+Number(x.story_points||0)+'">'+(x.story_points?'<span class="tn-points" title="Story points">'+Number(x.story_points)+' pts</span>':'<span class="tn-muted">—</span>')+'</td><td>'+priorityTag(x.priority||'MEDIUM')+'</td>'+createdCell(x.created_by_name,x.created_at)+updatedCell(x.updated_by_name,x.updated_at,x.created_by_name,x.created_at)+'<td><span class="tn-icon-actions">'+actionIcon('edit','data-story="'+esc(x.id)+'"','Edit story '+x.title)+(isCodeStory(x)?actionIcon('scan','data-scan-story="'+esc(x.id)+'"','Scan code for story '+x.title):actionIcon('play',((x.story_types||[]).includes('API')?'data-start-api-story':'data-start-story')+'="'+esc(x.id)+'"','Start testing story '+x.title))+(state.context?.projectRole==='PROJECT_MANAGER'?actionIcon('remove','data-delete-story="'+esc(x.id)+'"','Delete story '+x.title):'')+'</span></td></tr>').join('')||'<tr><td colspan="6" class="tn-empty">No stories yet. Use + Create to add one.</td></tr>';
 $('storyEnvironment').innerHTML='<option value="">Select environment</option>'+c.environments.filter(e=>e.is_active!==false).map(e=>'<option value="'+esc(e.id)+'">'+esc(e.name)+(e.is_default?' (default)':'')+'</option>').join('');
}

// ---- Story type (Functional / Code Intelligence) and Code branch (branches of the linked repository) ----
const STORY_TYPE_LABELS={FUNCTIONAL:'Functional',API:'API',CODE_SAST:'SAST',CODE_SECRETS:'Secrets',CODE_SCA:'SCA',CODE_AI_REVIEW:'AI code review',CODE_QUALITY:'Code quality'};
const branchCache={};
// Story type: Functional OR Code Intelligence (radio); under Code Intelligence its checks are tick boxes.
function storyTypeChecks(){return [...document.querySelectorAll('#storyTypePick input[name="storyTypes"]')];}
// Story type: Functional (website tests), Security testing (library security tests), API testing (REST API page) OR Code Intelligence (code scan only) — radio.
function storyKind(){return document.querySelector('#storyTypePick input[name="storyKind"]:checked')?.value||'FUNCTIONAL';}
// target: {type:'PULL_REQUEST'|'BRANCH'|'COMMIT', value} — what the story's code scan runs on.
function setStoryTypes(types,target,security=null,apiPick=null){
 const list=Array.isArray(types)&&types.length?types:['FUNCTIONAL'];
 const code=list.some(t=>String(t).startsWith('CODE_')),secStory=list.includes('SECURITY'),apiStory=list.includes('API');
 for(const r of document.querySelectorAll('#storyTypePick input[name="storyKind"]'))r.checked=r.value===(code?'CODE':secStory?'SECURITY':apiStory?'API':'FUNCTIONAL');
 storySecurityWanted=security?.scenarios||[];storySecurityRoleWanted=security?.role||'';storySecurityList=null;$('storySecurityTargets').value=(security?.targets||[]).join('\n');renderStorySecurityChecks();
 storyApiWanted={target:apiPick?.target||'',keys:[...(apiPick?.keys||[])]};storyApiTargets=null;storyApiOpsFor=null;storyApiMsg('');
 for(const c of storyTypeChecks())c.checked=code&&list.includes(c.value);
 $('storyTargetType').value=target?.type||'PULL_REQUEST';
 $('storyRepo').dataset.wanted=target?.repo||'';$('storyRepo').value=''; // a new story starts on the newest repository
 $('storyCodeBranch').dataset.wanted=target?.value||'';
 $('storyCodeBranch').dataset.wantedType=$('storyTargetType').value;
 syncStoryType();
}
// API testing story: the project API (Project → APIs) and the endpoints it tests, kept by key ("GET /api/orders").
// "Suggest from story" ticks the endpoints written in the story, or asks the AI when none are written; the person confirms.
let storyApiWanted={target:'',keys:[]},storyApiTargets=null,storyApiLoading=null,storyApiOpsFor=null,storyApiOps=[];
function storyApiMsg(text,kind){const el=$('storyApiMsg');if(!el)return;el.hidden=!text;el.className='small mt-1 '+(kind==='bad'?'text-danger':kind==='ok'?'text-success':'tn-muted');el.innerHTML=text||'';}
function storyApiTicked(){return [...document.querySelectorAll('#storyApiOps [data-story-api-op]:checked')].map(c=>c.dataset.storyApiOp);}
function storyApiLink(){return '/workspace.html?projectId='+encodeURIComponent(state.projectId||'')+'#apis';}
async function loadStoryApis(){
 const sel=$('storyApiTarget');if(!sel)return;
 if(!storyApiTargets){
  if(!storyApiLoading)storyApiLoading=api('/api/projects/'+encodeURIComponent(requireProject())+'/rest-targets').then(d=>{storyApiTargets=d.targets||[];}).catch(e=>{storyApiTargets=null;storyApiMsg('Could not load the APIs: '+esc(e.message),'bad');}).finally(()=>{storyApiLoading=null;});
  await storyApiLoading;if(!storyApiTargets)return;
 }
 const keep=storyApiWanted.target;
 sel.innerHTML=storyApiTargets.length?'<option value="">No API chosen (pick from the story text)</option>'+storyApiTargets.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+' ('+Number(x.operation_count||0)+(Number(x.operation_count)===1?' endpoint':' endpoints')+')</option>').join(''):'<option value="">No API in this project yet</option>';
 sel.disabled=!storyApiTargets.length;
 sel.value=storyApiTargets.some(x=>String(x.id)===String(keep))?String(keep):'';
 if(keep&&!sel.value){storyApiMsg('The API saved on this story was deleted. Choose another API.','bad');storyApiWanted={target:'',keys:[]};}
 else if(!storyApiTargets.length)storyApiMsg('Add the API first: <a href="'+esc(storyApiLink())+'" target="_blank" rel="noopener">Project → APIs →</a>');
 await renderStoryApiOps();
}
async function renderStoryApiOps(){
 const box=$('storyApiOps'),tid=$('storyApiTarget').value;$('storyApiSuggest').disabled=!tid;
 if(!tid){box.innerHTML='<div class="tn-muted small py-1">Choose an API to see its endpoints.</div>';return;}
 if(storyApiOpsFor!==tid){box.innerHTML='<div class="tn-muted small py-1">Loading endpoints…</div>';
  try{storyApiOps=(await api('/api/rest-targets/'+encodeURIComponent(tid)+'/operations')).operations||[];storyApiOpsFor=tid;}catch(e){box.innerHTML='<div class="text-danger small py-1">Could not load the endpoints: '+esc(e.message)+'</div>';return;}
  if($('storyApiTarget').value!==tid)return;
 }
 const want=String(storyApiWanted.target)===String(tid)?storyApiWanted.keys:[];
 box.innerHTML=storyApiOps.map(o=>'<label class="tn-api-story-op"><input type="checkbox" data-story-api-op="'+esc(o.operation_key)+'"'+(want.includes(o.operation_key)?' checked':'')+'><span class="tn-api-method">'+esc(o.method)+'</span><span class="tn-api-path">'+esc(o.path)+'</span><span class="tn-muted">'+esc(o.summary||'')+'</span></label>').join('')||'<div class="tn-muted small py-1">This API has no endpoints yet. Add them in <a href="'+esc(storyApiLink())+'" target="_blank" rel="noopener">Project → APIs →</a></div>';
 const gone=want.filter(k=>!storyApiOps.some(o=>o.operation_key===k));
 if(gone.length)storyApiMsg('No longer in this API (removed or renamed): '+esc(gone.join(', '))+'. Saving the story drops '+(gone.length===1?'it':'them')+'.','bad');
}
document.addEventListener('change',e=>{
 if(e.target.id==='storyApiTarget'){storyApiWanted={target:e.target.value,keys:[]};storyApiMsg('');renderStoryApiOps();return;}
 if(e.target.matches?.('#storyApiOps [data-story-api-op]'))storyApiWanted={target:$('storyApiTarget').value,keys:storyApiTicked()};
});
// Back from Project → APIs (opened in a new tab): load the APIs and endpoints again, keeping the ticks.
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!$('storyApiField')?.hidden&&$('storyModal')?.classList.contains('show')){storyApiTargets=null;storyApiOpsFor=null;loadStoryApis();}});
document.addEventListener('click',async e=>{
 if(!e.target.closest('#storyApiSuggest'))return;
 const btn=$('storyApiSuggest'),tid=$('storyApiTarget').value,form=$('storyForm');if(!tid)return;
 const text=[form.elements.namedItem('title')?.value,form.elements.namedItem('story')?.value,form.elements.namedItem('acceptanceCriteria')?.value].map(v=>String(v||'').trim()).filter(Boolean).join('\n\n');
 if(!String(form.elements.namedItem('story')?.value||'').trim()){storyApiMsg('Write the story first, then ask for suggestions.','bad');return;}
 btn.disabled=true;btn.textContent='Suggesting…';storyApiMsg('');
 try{
  const d=await api('/api/rest-targets/'+encodeURIComponent(tid)+'/suggest-operations',{method:'POST',body:JSON.stringify({story:text})});
  if($('storyApiTarget').value!==tid)return;
  const keys=d.operationKeys||[];
  if(!keys.length){storyApiMsg('No endpoint of this API fits the story. Tick the endpoints yourself.','bad');return;}
  storyApiWanted={target:tid,keys};
  for(const c of document.querySelectorAll('#storyApiOps [data-story-api-op]'))c.checked=keys.includes(c.dataset.storyApiOp);
  storyApiMsg((d.source==='AI'?'Suggested by AI':'Found in the story')+': '+esc(keys.join(', '))+'. Check them, then save the story.'+(d.source==='AI'&&d.reason?' <span class="tn-muted">('+esc(d.reason)+')</span>':''),'ok');
 }catch(err){storyApiMsg(esc(err.message),'bad');}
 finally{btn.disabled=!$('storyApiTarget').value;btn.textContent='Suggest from story';}
});
// Security story: the library scenarios as tick boxes (the ticked ones are kept when the list is drawn again).
let storySecurityWanted=[],storySecurityList=null,storySecurityRoleWanted='';
// Access-control tests (AUTHZ-…): "Log in as" lists the roles of the story environment's test users (no passwords).
async function renderStorySecurityRole(){
 const wrap=$('storySecurityRoleWrap'),sel=$('storySecurityRole');if(!wrap||!sel)return;
 const ticked=[...document.querySelectorAll('input[name="storySecurityScenario"]:checked')].map(c=>c.value),need=ticked.some(v=>/^AUTHZ-|^BIZ-|^AUTH-00[3-6]$|^(API-001|XSS-001|CSRF-001|METHOD-001|MASS-001|UPLOAD-001|SESS-001|TOKEN-001|VALID-001|PAGE-001|PARAM-001|SCHEMA-001|XSS-002|XSS-003|CSRF-002|SESS-002|SESS-003)$/.test(v)),required=ticked.some(v=>/^AUTHZ-|^BIZ-|^AUTH-00[3-6]$|^(MASS-001|SESS-001|TOKEN-001|SESS-002|SESS-003)$/.test(v));
 const lab=document.querySelector('label[for="storySecurityRole"]');if(lab)lab.textContent='Log in as (role)'+(required?' *':' (optional)');
 wrap.hidden=!need;if(!need)return;
 const keep=sel.value||storySecurityRoleWanted,envId=$('storyEnvironment')?.value;
 let envs=[];try{envs=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/environments')).environments||[];}catch{}
 const env=envs.find(e=>String(e.id)===String(envId))||envs.find(e=>e.is_default)||envs[0];
 const roles=[...new Set((env?.test_users||[]).filter(u=>u.role&&(u.hasPassword||u.hasToken)).map(u=>u.role))];
 sel.innerHTML='<option value="">Choose a role…</option>'+roles.map(r=>'<option'+(r===keep?' selected':'')+'>'+esc(r)+'</option>').join('');
 if(!roles.length)sel.innerHTML='<option value="">No test users with a password or API token on '+esc(env?.name||'this environment')+' (Environments → test users)</option>';
}
// The library tests grouped by area (a custom test goes to the group of the test it is based on); tests that change data
// or send many requests carry a warning mark (they run only with "Allow tests that change or delete data").
const SEC_GROUPS=[['Login & session',/^(AUTH|SESS|TLS)-/],['Access control',/^(AUTHZ|METHOD|MASS)-/],['API',/^(API|RATE|TOKEN|VALID|PAGE|PARAM|SCHEMA)-/],['Business logic',/^(BIZ-|RULE)/],['Injection & input',/^(XSS|SQLI|REDIR|PATH|CSRF|UPLOAD|CMDI|SSTI|NOSQL|SSRF|XXE|CORS)-/]];
const SEC_CHANGING={'AUTH-003':'changes data','AUTH-004':'changes data','AUTH-005':'changes data','RULE':'changes data','BIZ-001':'changes data','BIZ-002':'changes data','BIZ-003':'changes data','BIZ-004':'changes data','METHOD-001':'changes data','MASS-001':'changes data','UPLOAD-001':'changes data','RATE-001':'many requests','VALID-001':'changes data','XXE-001':'changes data','XSS-003':'changes data','CSRF-002':'changes data'};
const secGroupOf=x=>{const key=x.base_check||x.id;const g=SEC_GROUPS.find(([,re])=>re.test(key));return g?g[0]:'Other';};
function storySecurityGroups(list){
 const groupOf=secGroupOf;
 const names=[...SEC_GROUPS.map(g=>g[0]),'Other'];
 return names.map(name=>{
  const rows=list.filter(x=>groupOf(x)===name);if(!rows.length)return '';
  return '<div class="tn-sec-group-title">'+esc(name)+'</div>'+rows.map(x=>{const warn=SEC_CHANGING[x.base_check||x.id];
   return '<label><input type="checkbox" name="storySecurityScenario" value="'+esc(x.id)+'"'+(storySecurityWanted.includes(x.id)?' checked':'')+'> <span class="tn-sec-id">'+esc(x.id)+'</span> <span class="tn-muted">'+esc(x.title)+(x.custom?' (custom)':'')+'</span>'
    +(warn?' <span class="tn-sec-warn" title="Runs only when the environment allows tests that change or delete data">⚠ '+esc(warn)+'</span>':'')+'</label>';}).join('');
 }).join('');
}
// Story → Security tests: the chosen tests as tags (× removes one); "Choose tests…" opens the picker as a child popup
// (the story popup is hidden while it is open and comes back after Use / Cancel, with everything typed kept).
function storySecurityTicked(){return [...document.querySelectorAll('input[name="storySecurityScenario"]:checked')].map(c=>c.value);}
// Business rules for all projects use [names]; the story gives its own website's request for each name.
function storyRuleNames(){
 const box=$('storyRuleNames');if(!box)return;
 const rules=(storySecurityList||[]).filter(x=>x.base_check==='RULE'&&storySecurityTicked().includes(x.id));
 const need=[...new Set(rules.flatMap(x=>(x.default_targets||[]).map(l=>(String(l).trim().match(/\[([^\]]{1,60})\]\s*$/)||[])[1]).filter(Boolean).map(n=>n.trim())))];
 if(!need.length){box.hidden=true;box.innerHTML='';return;}
 const given=new Set($('storySecurityTargets').value.split(/\r?\n/).map(l=>(l.trim().match(/^\[([^\]]{1,60})\]\s*=\s*\S/)||[])[1]).filter(Boolean).map(n=>n.trim().toLowerCase()));
 const miss=need.filter(n=>!given.has(n.toLowerCase()));
 box.hidden=false;
 box.innerHTML='Business rule needs: '+need.map(n=>given.has(n.toLowerCase())?esc('['+n+']')+' <span class="text-success">✓</span>':'<span class="text-danger">'+esc('['+n+']')+' ⚠</span>').join(', ')
  +(miss.length?'<div class="tn-muted">Add a line for each, with your website\'s request, e.g. <code>'+esc('['+miss[0]+'] = POST /api/…')+'</code></div>':'');
}
$('storySecurityTargets')?.addEventListener('input',storyRuleNames);
function renderStorySecurityPicked(){
 const box=$('storySecurityPicked');if(!box)return;
 const ids=storySecurityTicked(),title=id=>(storySecurityList||[]).find(x=>x.id===id)?.title||'';
 setTimeout(storyRuleNames,0);
 box.innerHTML=ids.length?ids.map(id=>'<span class="tn-sec-chip" title="'+esc(title(id))+'">'+esc(id)+(SEC_CHANGING[id]?' ⚠':'')+'<button type="button" data-sec-unpick="'+esc(id)+'" aria-label="Remove '+esc(id)+'">×</button></span>').join('')+'<span class="tn-muted small">'+ids.length+' selected</span>':'<span class="tn-muted small">No tests chosen yet.</span>';
}
function setStorySecurityTicks(ids){
 for(const c of document.querySelectorAll('input[name="storySecurityScenario"]'))c.checked=ids.includes(c.value);
 storySecurityWanted=[...ids];syncStoryType();
}
// Picker popup (requirement: table with a group column): one row per test, filter by text and group; clicking a row ticks it.
function secPickTable(list){
 const order=[...SEC_GROUPS.map(g=>g[0]),'Other'],rows=[...list].sort((a,b)=>order.indexOf(secGroupOf(a))-order.indexOf(secGroupOf(b))||String(a.id).localeCompare(String(b.id)));
 return '<table class="table tn-table tn-sec-pick-table"><thead><tr><th class="tn-sec-pick-tick"></th><th>Test</th><th>What it checks</th><th>Group</th><th>Note</th></tr></thead><tbody>'+rows.map(x=>{const warn=SEC_CHANGING[x.base_check||x.id],g=secGroupOf(x);
  return '<tr data-group="'+esc(g)+'"><td class="tn-sec-pick-tick"><input type="checkbox" name="secPick" value="'+esc(x.id)+'" aria-label="'+esc(x.id)+'"></td><td class="tn-sec-id">'+esc(x.id)+'</td><td>'+esc(x.title)+(x.base_check==='RULE'?' <span class="tn-muted">('+(x.scope==='ALL'?'business rule, all projects':'business rule')+')</span>':x.custom?' <span class="tn-muted">(custom)</span>':'')+'</td><td class="tn-sec-pick-nowrap">'+esc(g)+'</td><td class="tn-sec-pick-nowrap">'+(warn?'<span class="tn-sec-warn" title="Runs only when the environment allows tests that change or delete data">⚠ '+esc(warn)+'</span>':'')+'</td></tr>';}).join('')
  +'</tbody></table><div class="tn-muted small px-2 py-3" id="secPickNone" hidden>No test matches the search.</div>';
}
function secPickFilter(){
 const q=$('secPickSearch').value.trim().toLowerCase(),g=$('secPickGroup').value;let shown=0;
 for(const tr of $('secPickList').querySelectorAll('tbody tr')){tr.hidden=(!!q&&!tr.textContent.toLowerCase().includes(q))||(!!g&&tr.dataset.group!==g);if(!tr.hidden)shown++;}
 const none=$('secPickNone');if(none)none.hidden=shown>0;
}
function openSecPicker(){
 const list=$('secPickList');if(!list)return;
 if(!storySecurityList){renderStorySecurityChecks();setTimeout(()=>{if(storySecurityList)openSecPicker();},800);return;}
 const keep=storySecurityTicked();
 list.innerHTML=secPickTable(storySecurityList);
 const groups=[...SEC_GROUPS.map(g=>g[0]),'Other'].filter(n=>storySecurityList.some(x=>secGroupOf(x)===n));
 $('secPickGroup').innerHTML='<option value="">All groups</option>'+groups.map(n=>'<option>'+esc(n)+'</option>').join('');
 for(const c of list.querySelectorAll('input[name="secPick"]'))c.checked=keep.includes(c.value);
 $('secPickSearch').value='';$('secPickGroup').value='';secPickFilter();secPickCount();
 bootstrap.Modal.getOrCreateInstance($('storyModal')).hide();
 $('secPickDialog').showModal();$('secPickSearch').focus();
}
function secPickCount(){const n=$('secPickList').querySelectorAll('input[name="secPick"]:checked').length;$('secPickUse').textContent=n?'Use '+n+' test'+(n===1?'':'s'):'Use tests';}
function closeSecPicker(use){
 if(use)setStorySecurityTicks([...$('secPickList').querySelectorAll('input[name="secPick"]:checked')].map(c=>c.value));
 const d=$('secPickDialog');if(d.open)d.close();
 bootstrap.Modal.getOrCreateInstance($('storyModal')).show();
}
document.addEventListener('click',e=>{
 if(e.target.closest('#storySecurityChoose')){openSecPicker();return;}
 const un=e.target.closest('[data-sec-unpick]');if(un){setStorySecurityTicks(storySecurityTicked().filter(id=>id!==un.dataset.secUnpick));return;}
 const b=e.target.closest('[data-sec-pick]');if(b){closeSecPicker(b.dataset.secPick==='use');return;}
 const tr=e.target.closest('.tn-sec-pick-table tbody tr');if(tr&&e.target.name!=='secPick'){const c=tr.querySelector('input[name="secPick"]');if(c){c.checked=!c.checked;secPickCount();}}
});
$('secPickDialog')?.addEventListener('cancel',e=>{e.preventDefault();closeSecPicker(false);});
document.addEventListener('change',e=>{if(e.target.name==='secPick')secPickCount();});
$('secPickSearch')?.addEventListener('input',secPickFilter);
$('secPickGroup')?.addEventListener('change',secPickFilter);
function renderStorySecurityChecks(){
 const box=$('storySecurityChecks');if(!box)return;
 const done=list=>{box.innerHTML=storySecurityGroups(list)||'<span class="tn-muted small">No security scenarios in the library.</span>';syncStoryType();};
 if(storySecurityList)return done(storySecurityList);
 box.innerHTML='<span class="tn-muted small">Loading security tests…</span>';
 api('/api/projects/'+encodeURIComponent(requireProject())+'/security/scenarios').then(d=>{storySecurityList=d.scenarios||[];done(storySecurityList);}).catch(()=>{box.innerHTML='<span class="text-danger small">Could not load the security tests.</span>';});
}
function syncStoryType(){
 const code=storyKind()==='CODE',secStory=storyKind()==='SECURITY',apiStory=storyKind()==='API',checks=storyTypeChecks(),on=checks.filter(c=>c.checked);
 $('storySecurityField').hidden=!secStory;
 $('storyApiField').hidden=!apiStory;if(apiStory)loadStoryApis();
 renderStorySecurityPicked();
 if(secStory)renderStorySecurityRole();
 for(const c of checks)c.disabled=!code; // code checks only count for a Code Intelligence story
 const secOn=[...document.querySelectorAll('input[name="storySecurityScenario"]:checked')].map(c=>c.value);
 $('storyTypeSummary').textContent=apiStory?'API':secStory?(secOn.length?'Security: '+secOn.join(', '):'Security: tick at least one test'):!code?'Functional':on.length===checks.length?'Code Intelligence (all)':on.length?'Code Intelligence: '+on.map(c=>STORY_TYPE_LABELS[c.value]).join(', '):'Code Intelligence: tick at least one check';
 $('storyBranchField').hidden=!code;
 // Only the fields of the chosen type: website-testing parts (known pages, page scope, the testing note, Test Studio button)
 // and acceptance criteria are hidden for a code scan or security story (their ticked checks decide pass / fail).
 for(const id of ['storyPagesRow','storyFunctionalNote','storyLaunch','storyAcceptField']){const e=$(id);if(e)e.hidden=code||secStory||(apiStory&&id!=='storyAcceptField');}
 if($('storyFormTag'))$('storyFormTag').textContent=code?'Code scan':secStory?'Security':'AI-first testing';
 // Header (new story only; an edit keeps "Edit story · ST-…"), main box label and placeholder follow the type.
 if(!$('storyId')?.value)$('storyFormTitle').textContent=code?'Write code scan story':secStory?'Write security story':'Write business story';
 const label=code?'What the code change does':secStory?'What must stay secure':'Business user story',box=$('storyForm')?.elements.namedItem('story');
 if($('storyTextLabel'))$('storyTextLabel').textContent=label+' *';
 if(box){box.setAttribute('aria-label',label);box.placeholder=code?'As the shop owner, I want the SEO changes to be safe, so that search engines find the shop without opening security holes.':apiStory?'As a customer, I want the login API to refuse wrong passwords, so that nobody can sign in as me.':secStory?'Customers must only see their own invoices: the invoice pages and APIs need a login and a valid token.':'As a customer, I want to sign in so that I can view my account...';}
 // The story's ⛶ Scan: on when code scanning is enabled and the story is saved (re-applied after the form's permission switch).
 syncStoryScanButton();
 if(code)loadStoryTargets();
}
// Scan by → the list of pull requests, branches or recent commits of the linked repository (search box).
const TARGET_HINTS={PULL_REQUEST:'Pull requests (open first)',BRANCH:'Branches',COMMIT:'Recent commits of the default branch'};
// "Pull request" on GitHub, "Merge request" on GitLab — same choice, the provider's own word.
function prWords(provider){return provider==='gitlab'?{one:'merge request',many:'merge requests',One:'Merge request',Many:'Merge requests',mark:'!'}:{one:'pull request',many:'pull requests',One:'Pull request',Many:'Pull requests',mark:'#'};}
// Other Git servers have no pull requests (a feature of the hosting site, not of git): the choice is turned off.
function setPrOption(select,provider){const o=select?.querySelector('option[value="PULL_REQUEST"]');if(!o)return;o.textContent=prWords(provider).One+(provider==='git'?' (not available)':'');o.disabled=provider==='git';if(o.disabled&&select.value==='PULL_REQUEST'){select.value='BRANCH';select.dispatchEvent(new Event('change',{bubbles:true}));}}
// Story → Repository: a project can link GitHub and GitLab repositories, so the story says which one it scans.
// The list shows the linked (enabled) repositories, newest first; the story's saved one is chosen when editing.
let storyRepoList=null;
async function loadStoryRepos(){
 const sel=$('storyRepo');
 if(!storyRepoList)storyRepoList=((await api('/api/projects/'+encodeURIComponent(requireProject())+'/repositories')).repositories||[]).filter(r=>r.source_enabled!==false);
 const keep=sel.dataset.wanted||sel.value;
 sel.innerHTML=storyRepoList.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.repo_full_name)+' · '+providerName(r)+'</option>').join('');
 if(keep&&storyRepoList.some(r=>String(r.id)===String(keep)))sel.value=keep;
 sel.dataset.wanted='';sel.hidden=!storyRepoList.length;
}
async function loadStoryTargets(){
 const p=requireProject(),type=$('storyTargetType').value,input=$('storyCodeBranch'),hint=$('storyBranchHint');
 hint.textContent='Loading…';
 try{
  await loadStoryRepos();
  const repoId=$('storyRepo').value;
  // Remember a list only when a repository is linked, so linking one later shows its list at once.
  const key=p+'|'+repoId+'|'+type,d=branchCache[key]||await api('/api/projects/'+encodeURIComponent(p)+'/repository-targets?type='+type+(repoId?'&repoId='+encodeURIComponent(repoId):''));
  if(d.repository)branchCache[key]=d;
  if(type!==$('storyTargetType').value||repoId!==$('storyRepo').value)return; // changed while loading
  if(!d.repository){input.disabled=true;input.value='';$('storyTargetType').disabled=true;hint.textContent='Link a repository in the Source code tab to choose what to scan.';return;}
  input.disabled=false;$('storyTargetType').disabled=false;
  const wanted=input.dataset.wantedType===type?input.dataset.wanted:'';
  window.TNPick.attach(input,d.items,{value:wanted||(type==='BRANCH'?d.defaultBranch:''),showAllOnOpen:true});
  // A list left open from the previous type is closed, so the next click shows the new list.
  const openList=input.closest('.tn-pick')?.querySelector('.tn-pick-list');if(openList)openList.hidden=true;
  if(!wanted&&type!=='BRANCH'){input.value='';input.dataset.value='';}
  // GitLab calls pull requests "merge requests" (numbers start with !).
  const pr=prWords(d.provider);setPrOption($('storyTargetType'),d.provider);
  input.placeholder=type==='PULL_REQUEST'?'Search '+pr.one:type==='COMMIT'?'Search commit':'Search branch';
  hint.textContent=d.items.length?(type==='PULL_REQUEST'?pr.Many+' (open first)':TARGET_HINTS[type])+' of '+d.repository+(type==='BRANCH'?' · default: '+d.defaultBranch:''):'No '+(type==='PULL_REQUEST'?pr.many:type==='COMMIT'?'commits':'branches')+' found in '+d.repository+'.';
 }catch(err){delete branchCache[p+'|'+($('storyRepo').value||'')+'|'+type];input.disabled=true;hint.textContent=err.message;}
}
function clearTargetCache(){for(const k of Object.keys(branchCache))delete branchCache[k];storyRepoList=null;}
// A Code Intelligence story has code checks (CODE_*) instead of Functional; its ▶ starts a code scan, not test case generation.
function isCodeStory(x){return Array.isArray(x.story_types)&&x.story_types.some(t=>String(t).startsWith('CODE_'));}
function storyTypeTags(x){
 const types=Array.isArray(x.story_types)&&x.story_types.length?x.story_types:['FUNCTIONAL'];
 // Functional as its own tag; the Code Intelligence checks together in one tag (branch on hover).
 const code=types.filter(t=>t.startsWith('CODE_')).map(t=>STORY_TYPE_LABELS[t]||t);
 return '<div class="tn-story-types">'+(types.includes('FUNCTIONAL')?'<span class="tn-tag">Functional</span>':'')
  +(types.includes('API')?'<span class="tn-tag tn-tag-code" title="'+esc((x.api_operation_keys||[]).length?'API testing: '+x.api_operation_keys.join(', '):'Tested on the API testing page')+'">API</span>':'')+(types.includes('SECURITY')?'<span class="tn-tag tn-tag-code" title="Security tests: '+esc((x.security_scenarios||[]).join(', ')+((x.security_targets||[]).length?' · on '+x.security_targets.join(', '):''))+'">Security</span>':'')
  +(code.length?'<span class="tn-tag tn-tag-code" title="Code Intelligence · scan by '+esc(targetText(x))+'">Code: '+esc(code.join(' · '))+'</span>':'')+'</div>';
}
// "pull request #45", "branch main", "commit a1b2c3d" (empty = project default branch).
function targetText(x){const t=x.code_target_type||'BRANCH',v=x.code_target||x.code_branch||'';if(!v)return 'project default branch';return t==='PULL_REQUEST'?'pull request #'+v:t==='COMMIT'?'commit '+v.slice(0,7):'branch '+v;}
function clearStory(){
 $('storyForm').reset();$('storyId').value='';$('storyFormTitle').textContent='Write business story';
 setStoryTypes(['FUNCTIONAL'],{type:'PULL_REQUEST',value:''});
 const chosen=state.context?.environments.find(e=>e.is_active!==false&&e.is_default)||state.context?.environments.find(e=>e.is_active!==false);
 if(chosen)$('storyEnvironment').value=chosen.id;
}
function selectStory(id){
 const story=state.context?.stories.find(x=>String(x.id)===String(id));if(!story)return;
 const form=$('storyForm');$('storyId').value=story.id;
 for(const [key,val] of Object.entries({title:story.title,referenceNo:story.reference_no,story:story.story,acceptanceCriteria:story.acceptance_criteria,pagePaths:story.page_paths,priority:story.priority,environmentId:story.environment_id,storyPoints:story.story_points,pageScope:story.page_scope||'ALL_DISCOVERED_PAGES'})){
 if(form.elements.namedItem(key))form.elements.namedItem(key).value=val||'';
 }
 setStoryTypes(story.story_types,{type:story.code_target_type||'BRANCH',value:story.code_target||story.code_branch||'',repo:story.code_repository_id||''},{scenarios:story.security_scenarios||[],targets:story.security_targets||[],role:story.security_role||''},{target:story.api_target_id||'',keys:story.api_operation_keys||[]});
 $('storyFormTitle').textContent='Edit story · '+(story.reference_no||'');
 show('stories');
 openStoryModal();
}
// Story form lives in a popup: opened by "+ Create" (new story) or the edit icon (existing story).
function openStoryModal(){storyFormError('');loadCodeStatus();bootstrap.Modal.getOrCreateInstance($('storyModal')).show();}
function storyFormError(message){const el=$('storyFormError');if(!el)return;el.textContent=message;el.classList.toggle('d-none',!message);}
async function saveStory(){
 const p=requireProject(),values=formPayload($('storyForm')),id=$('storyId').value;
 values.storyTypes=storyKind()==='CODE'?storyTypeChecks().filter(c=>c.checked).map(c=>c.value):storyKind()==='SECURITY'?['SECURITY']:storyKind()==='API'?['API']:['FUNCTIONAL'];
 if(storyKind()==='SECURITY'){
  values.securityScenarios=[...document.querySelectorAll('input[name="storySecurityScenario"]:checked')].map(c=>c.value);
  if(!values.securityScenarios.length)throw Error('Tick at least one security test for a Security story.');
  values.securityTargets=$('storySecurityTargets').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  if(!$('storySecurityRoleWrap').hidden){values.securityRole=$('storySecurityRole').value;if(!values.securityRole&&values.securityScenarios.some(v=>/^AUTHZ-|^BIZ-|^AUTH-00[3-6]$|^(MASS-001|SESS-001|TOKEN-001|SESS-002|SESS-003)$/.test(v)))throw Error('Choose the role to log in as (needed for access-control, mass assignment and logout tests).');}
 }
 if(storyKind()==='API'&&storyApiTargets){
  values.apiTargetId=$('storyApiTarget').value||null;
  values.apiOperationKeys=values.apiTargetId?(storyApiOpsFor===values.apiTargetId?storyApiTicked():storyApiWanted.keys):[];
  if(values.apiTargetId&&!values.apiOperationKeys.length)throw Error('Tick at least one endpoint to test, or choose "No API chosen".');
 }
 if(!values.storyTypes.length)throw Error('Tick at least one Code Intelligence check.');
 values.codeTargetType=$('storyTargetType').value;values.codeTarget='';
 values.codeRepositoryId=values.storyTypes.some(t=>t.startsWith('CODE_'))?($('storyRepo').value||null):null;
 if(values.storyTypes.some(t=>t.startsWith('CODE_'))&&!$('storyCodeBranch').disabled){
  const b=window.TNPick.value($('storyCodeBranch'));
  if(b===null)throw Error('Choose a '+($('storyTargetType').value==='PULL_REQUEST'?'pull request':$('storyTargetType').value==='COMMIT'?'commit':'branch')+' from the list, or clear it to use the default branch.');
  values.codeTarget=b||'';
 }
 const path='/api/projects/'+encodeURIComponent(p)+'/stories'+(id?'/'+encodeURIComponent(id):'');
 const d=await api(path,{method:id?'PATCH':'POST',body:JSON.stringify(values)});
 await loadWorkspace();notice('Story saved to this project.','success');
 return d.story;
}
async function launchStory(){
 requireProject();const form=$('storyForm');if(!form.reportValidity())return;
 const current=$('storyId').value;const saved=await saveStory();
 const env=state.context.environments.find(e=>e.is_active!==false&&e.id===form.elements.namedItem('environmentId').value)||state.context.environments.find(e=>e.is_active!==false&&e.is_default)||state.context.environments.find(e=>e.is_active!==false);
 const project=state.context.project;
 const storyContext=[saved.story,saved.acceptance_criteria?'Acceptance criteria:\n'+saved.acceptance_criteria:'',project.scope_in?'Project scope:\n'+project.scope_in:'',project.scope_out?'Out of scope (do not test):\n'+project.scope_out:'',project.business_rules?'Business rules:\n'+project.business_rules:''].filter(Boolean).join('\n\n');
 const handoff={projectId:state.projectId,storyId:saved.id,story:storyContext,pagePaths:saved.page_paths||'',targetUrl:env?.base_url||project.target_url||'',environmentName:env?.name||'Test'};
 if(!handoff.targetUrl)throw Error('Configure a project environment or target URL before testing.');
 sessionStorage.setItem('testnexus:runnerHandoff',JSON.stringify(handoff));sessionStorage.setItem('testnexus:runnerOrigin','project');
 window.location.href='/runner';
}
async function launchTaskTest(){const project=requireProject(),taskId=state.taskId;if(!taskId)throw Error('Select a task first.');const detail=await api('/api/work-items/'+encodeURIComponent(taskId)+'/details');const task=detail.task;if(!['QA','PROJECT_MANAGER'].includes(detail.projectRole))throw Error('QA or project manager role required.');const env=state.context.environments.find(e=>e.is_active!==false&&e.is_default)||state.context.environments.find(e=>e.is_active!==false);const profile=state.context.project;const targetUrl=env?.base_url||profile.target_url;if(!targetUrl)throw Error('Set a project target URL or environment before testing.');const story=['Test task: '+task.title,task.description||'',task.external_case_id?'Linked test case: '+task.external_case_id:'',profile.business_rules?'Project business rules: '+profile.business_rules:'',profile.scope_in?'In scope: '+profile.scope_in:''].filter(Boolean).join('\n\n');sessionStorage.setItem('testnexus:runnerHandoff',JSON.stringify({projectId:project,taskId,story,targetUrl,environmentName:env?.name||'Test'}));sessionStorage.setItem('testnexus:runnerOrigin','project');window.location.href='/runner';}
function updateTaskSelection(){
 const count=document.querySelectorAll('.task-select:checked').length;
 $('taskSelectionCount').textContent=count+' selected';
 $('batchRetest').disabled=count===0;
 const all=document.querySelectorAll('.task-select');
 $('allTasks').checked=all.length>0&&count===all.length;
 $('allTasks').indeterminate=count>0&&count<all.length;
}
// A passing retest that completed the task: shown on top of the Tasks list until someone clicks OK.
function retestLine(x){
 if(x.retest_result!=='PASSED')return '';
 const run=(String(x.retest_comment||'').match(/(Run|Scan) #\d+/)||[])[0];
 const mine=String(x.assigned_to||'')===String(state.user?.id||state.user?.sub||'');
 return '<div class="tn-retest-line ok" role="status"><span>✓ Retest passed'+(run?' · '+esc(run):'')+(x.retest_at?' · '+esc(dateTime(x.retest_at)):'')+' · task completed</span>'
  +(canRerun()||mine?'<button type="button" class="tn-retest-btn" data-retest-seen="'+esc(x.id)+'">OK</button>':'')+'</div>';
}
function renderTasks(){
 let tasks=state.tasks.filter(x=>!x.deleted_at),status=$('taskStatusFilter')?.value||'';
 const q=$('taskSearch').value.trim().toLowerCase();
 if(status==='DELETED'){
 const deleted=(state.deletedTasks||[]).filter(x=>!q||String(x.title||'').toLowerCase().includes(q));
 $('tasksBody').innerHTML=deleted.map(x=>'<tr><td></td><td><strong>'+esc(x.title)+'</strong></td><td>—</td><td>—</td><td>—</td><td>'+display(x.deleted_by_name)+'</td><td>'+statusTag('CANCELLED')+'</td><td>—</td><td>'+dateTime(x.deleted_at)+'</td><td><span class="tn-icon-actions">'+actionIcon('restore','data-restore="'+esc(x.id)+'"','Restore task '+x.title)+'</span></td></tr>').join('')||'<tr><td colspan="10" class="tn-empty">No deleted tasks match your search.</td></tr>';
 $('taskVisibleCount').textContent=deleted.length;updateTaskSelection();return;
 }
 if(status)tasks=tasks.filter(t=>t.status===status);
 const source=$('taskSourceFilter')?.value||'';
 if(source)tasks=tasks.filter(t=>(t.origin||'MANUAL')===source);
 if(q)tasks=tasks.filter(t=>[taskNo(t.task_number),t.title,t.work_type,workTypeLabel(t.work_type),t.external_case_id,t.assigned_to_name,t.team_name,t.case_category,taskNo(t.parent_task_number),t.story_ref,t.story_title].some(v=>String(v||'').toLowerCase().includes(q)));
 tasks=[...tasks].sort((a,b)=>(b.retest_result==='PASSED'?1:0)-(a.retest_result==='PASSED'?1:0));
 {
  const all=new Map(state.tasks.map(t=>[t.id,t]));
  const depth=t=>{let n=0,p=t.parent_work_item_id,seen=new Set([t.id]);while(p&&all.has(p)&&!seen.has(p)&&n<8){seen.add(p);n++;p=all.get(p).parent_work_item_id;}return n;};
  const order=[];const byParent=new Map();for(const t of tasks){const key=t.parent_work_item_id||'';if(!byParent.has(key))byParent.set(key,[]);byParent.get(key).push(t);}
  const visited=new Set();const walk=t=>{if(visited.has(t.id))return;visited.add(t.id);order.push({...t,_depth:depth(t)});for(const child of byParent.get(t.id)||[])walk(child);};
  for(const t of tasks)if(!t.parent_work_item_id||!tasks.some(x=>x.id===t.parent_work_item_id))walk(t);
  for(const t of tasks)walk(t);tasks=order;
 }
 $('tasksBody').innerHTML=tasks.map(x=>'<tr'+(x.retest_result==='PASSED'?' class="tn-retest-pass"':'')+'><td><input type="checkbox" class="task-select" value="'+esc(x.id)+'" aria-label="Select '+esc(x.title)+'"></td><td><div class="tn-task-name" style="--task-depth:'+Math.min(x._depth||0,8)+'">'+(x._depth?' <span class="tn-tree-mark" aria-hidden="true">↳</span>':'')+'<div><span class="tn-task-no">'+taskNo(x.task_number)+'</span>'+(x.story_points?' <span class="tn-points" title="Story points">'+Number(x.story_points)+' pts</span>':'')+' <button class="tn-link tn-task-title" data-task="'+esc(x.id)+'">'+esc(x.title)+'</button>'+jiraTaskRef(x)+'<div class="tn-muted">'+esc(workTypeLabel(x.work_type))+(x.origin==='FAILED_TEST'?' · from a failed test':x.origin==='CODE_FINDING'?' · from a code scan':x.origin==='SECURITY_FINDING'?' · from a security finding':x.origin==='ACCESSIBILITY_FINDING'?' · from an accessibility finding':'')+'</div>'+retestLine(x)+'</div></div></td><td>'+(x.parent_task_number?'<button class="tn-link" data-task="'+esc(x.parent_work_item_id)+'" title="'+esc(x.parent_title||'')+'">'+taskNo(x.parent_task_number)+'</button>':'—')+'</td><td>'+(x.story_ref?'<button class="tn-link" data-story="'+esc(x.story_id)+'" title="'+esc(x.story_title||'')+'">'+esc(x.story_ref)+'</button>'+(x.story_story_points?'<div class="tn-muted">'+Number(x.story_story_points)+' pts</div>':''):'—')+'</td><td>'+display(x.team_name)+'</td><td>'+(x.assigned_to_name?'<strong>'+esc(x.assigned_to_name)+'</strong>'+(x.assigned_role?'<div class="tn-muted">'+esc(ROLE_NAMES[x.assigned_role]||x.assigned_role)+(x.assigned_by_system?' · by system':'')+'</div>':''):'<span class="tn-muted">Not assigned</span>')+'</td><td>'+statusTag(x.status)+'</td><td data-sort="'+Number(x.progress_percent||0)+'"><div class="tn-progress" title="'+Number(x.progress_percent||0)+'% · time spent '+esc(hoursText(x.time_spent_minutes))+'"><span style="width:'+Number(x.progress_percent||0)+'%"></span></div><div class="tn-muted">'+Number(x.progress_percent||0)+'%'+(x.time_spent_minutes?' · '+esc(hoursText(x.time_spent_minutes)):'')+'</div></td>'+updatedCell(x.updated_by_name,x.updated_at,x.created_by_name,x.created_at)+'<td><span class="tn-icon-actions">'+actionIcon('eye','data-task="'+esc(x.id)+'"','Open task '+x.title)+actionIcon('edit','data-edit-task="'+esc(x.id)+'"','Edit task '+x.title)+(x.origin==='CODE_FINDING'?(['PROJECT_MANAGER','QA'].includes(state.context?.projectRole)?actionIcon('scan','data-scan-task="'+esc(x.id)+'"','Scan again for task '+x.title):''):x.origin==='ACCESSIBILITY_FINDING'?(['PROJECT_MANAGER','QA'].includes(state.context?.projectRole)?actionIcon('scan','data-a11y-scan-task="'+esc(x.id)+'"','Scan the pages of task '+x.title+' again'):''):actionIcon('play','data-start-task="'+esc(x.id)+'"','Start testing task '+x.title))+(state.context?.projectRole==='PROJECT_MANAGER'?actionIcon('remove','data-delete-task="'+esc(x.id)+'"','Delete task '+x.title):'')+'</span></td></tr>').join('')||'<tr><td colspan="10" class="tn-empty">No tasks match your filters. Clear the search or change the filters.</td></tr>';
 $('taskVisibleCount').textContent=tasks.length;updateTaskSelection();
}
const canRerun=()=>['QA','PROJECT_MANAGER'].includes(state.context?.projectRole);
function renderReports(){
 // One row per run; re-runs are attempts inside it (see runGroups on the server).
 const runs=state.context.runGroups||[],passed=runs.reduce((n,r)=>n+Number(r.passed||0),0),failed=runs.reduce((n,r)=>n+Number(r.failed||0),0);
 const total=passed+failed,rate=total?Math.round(passed/total*100):0,last=runs[0];
 const kpi=(icon,tone,label,value,extra='')=>'<div class="tn-kpi"><span class="tn-kpi-label"><span class="tn-kpi-icon tn-kpi-'+tone+'" aria-hidden="true">'+icon+'</span>'+label+'</span><b>'+value+'</b>'+extra+'</div>';
 const svg=p=>'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">'+p+'</svg>';
 $('runKpis').innerHTML=
  kpi(svg('<path d="M20 6 9 17l-5-5"/>'),rate>=90?'green':rate>=70?'amber':'orange','Pass rate',total?rate+'%':'—',total?'<div class="tn-mini-bar" role="img" aria-label="'+rate+' percent passed"><span style="width:'+rate+'%"></span></div>':'')+
  kpi(svg('<path d="m8 5 11 7-11 7z"/>'),'violet','Test runs',runs.length)+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),'green','Tests passed',passed)+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>'),failed?'orange':'slate','Tests failed',failed)+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),'blue','Last run',last?esc(date(last.last_at||last.completed_at)):'—',last?'<div class="tn-kpi-sub">'+esc(last.last_by_name||last.executed_by_name||'Unknown')+'</div>':'');
 $('runsCountRuns').textContent=runs.length;
 $('runsBody').innerHTML=runs.map(r=>{const p=Number(r.passed||0),f=Number(r.failed||0),t=p+f,pct=t?Math.round(p/t*100):0;return '<tr><td data-sort="'+esc(r.completed_at||'')+'"><strong>Run #'+esc(r.run_number)+'</strong></td><td data-sort="'+pct+'"><div class="tn-run-result"><span class="tn-result '+(f?'fail':'pass')+'">'+(f?'Failed':'Passed')+'</span><span class="tn-run-bar" role="img" aria-label="'+p+' passed, '+f+' failed"><span style="width:'+pct+'%"></span></span><span class="tn-run-counts">'+p+' / '+t+'</span></div></td><td>'+display(r.environment)+'</td><td data-sort="'+(1+Number(r.rerun_count||0))+'">'+(1+Number(r.rerun_count||0))+'</td>'+createdCell(r.executed_by_name,r.completed_at)+updatedCell(r.last_by_name||r.executed_by_name,r.last_at||r.completed_at,r.executed_by_name,r.completed_at)+'<td><span class="tn-icon-actions">'+actionIcon('eye','data-open-run="'+esc(r.id)+'"','View run '+r.run_number+' test cases')+actionIcon('report','data-run-report="'+esc(r.latest_attempt_id||r.id)+'" data-report-label="Run #'+esc(r.run_number)+(Number(r.rerun_count)?' · Attempt '+(1+Number(r.rerun_count)):'')+'"','Report of run '+r.run_number+(Number(r.rerun_count)?' (latest attempt)':''))+(r.has_ai_report?actionIcon('ai','data-run-ai="'+esc(r.latest_attempt_id||r.id)+'" data-report-label="Run #'+esc(r.run_number)+(Number(r.rerun_count)?' · Attempt '+(1+Number(r.rerun_count)):'')+'"','AI report of run '+r.run_number+(Number(r.rerun_count)?' (latest attempt)':'')):actionIcon('ai','aria-disabled="true" data-no-ai','No AI report was generated for this run'))+(canRerun()?actionIcon('play','data-rerun-run="'+esc(r.id)+'" data-run-label="Run #'+esc(r.run_number)+'"','Re-run run '+r.run_number):'')+'</span></td></tr>';}).join('')||'<tr><td colspan="7" class="tn-empty">No test runs yet. Start testing from Context &amp; scope.</td></tr>';
}
// Run details (eye on Runs & reports): every test case of that run with its result and evidence.
function openRunDialog(sessionId,runNumber){
 const run=(state.context?.runs||[]).find(r=>String(r.session_id)===String(sessionId)&&String(r.run_number)===String(runNumber))||{};
 const rows=(state.evidence||[]).filter(x=>String(x.session_id)===String(sessionId)&&(!runNumber||String(x.run_number)===String(runNumber)));
 const passed=rows.filter(x=>x.passed).length,failed=rows.length-passed,pct=rows.length?Math.round(passed/rows.length*100):0;
 $('runDialogTitle').textContent='Run #'+(run.run_number||runNumber||'');
 $('runDialogMeta').textContent=[run.environment,dateTime(run.completed_at),run.executed_by_name?'by '+run.executed_by_name:''].filter(Boolean).join(' · ');
 $('runDialogSummary').innerHTML=rows.length?'<span class="tn-result pass">'+passed+' passed</span><span class="tn-result fail">'+failed+' failed</span><span class="tn-run-bar" role="img" aria-label="'+pct+' percent passed"><span style="width:'+pct+'%"></span></span><strong>'+pct+'%</strong>':'';
 $('runDialogBody').innerHTML=rows.map(x=>'<tr><td><span class="tn-case-id">'+esc(x.external_case_id||'—')+'</span></td><td>'+esc(String(x.title||'').replace(/^Test execution\s+\S+\s+-\s+/i,''))+'</td><td><span class="tn-result '+(x.passed?'pass':'fail')+'">'+(x.passed?'Passed':'Failed')+'</span></td><td>'+evidenceButtons(x.evidence_json)+'</td></tr>').join('')||'<tr><td colspan="4" class="tn-empty">No test case results are saved for this run.</td></tr>';
 $('runDialogNote').textContent='';
 $('runDialogReport').dataset.session=sessionId;
 $('runDialog').showModal();
}
document.addEventListener('click',async e=>{
 if(e.target.closest('[data-close-run]')||e.target===$('runDialog')){$('runDialog').close();return;}
 const btn=e.target.closest('#runDialogReport');if(!btn)return;
 // The full HTML report exists only when "Generate AI Analysis Report" was used on the testing page.
 try{await download('/api/reports/'+encodeURIComponent(btn.dataset.session));}
 catch{$('runDialogNote').textContent='No full report was generated for this run. Use "Generate AI Analysis Report" on the testing page after a run to create one.';}
});
function evidenceButtons(meta){
 if(!meta||typeof meta!=='object')return '<span class="tn-muted">No evidence stored</span>';
 const e=meta.evidence||meta;
 return ['screenshotUrl','videoUrl'].filter(k=>typeof e[k]==='string'&&(e[k].startsWith('/api/artifacts/')||(/^\/api\/projects\/[^/]+\/run-evidence\//.test(e[k])))).map(k=>'<span class="tn-icon-actions">'+actionIcon(k==='videoUrl'?'video':'image','data-evidence="'+esc(e[k])+'"',k==='videoUrl'?'View video evidence':'View screenshot evidence')+'</span>').join('')||'<span class="tn-muted">No retained media URL</span>';
}
async function loadWorkflow(){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/workflow');
 const f=$('workflowForm'),w=d.workflow||{};
 f.elements.namedItem('autoCreateFailedTasks').checked=!!w.auto_create_failed_tasks;
 f.elements.namedItem('autoCloseVerifiedRetests').checked=!!w.auto_close_verified_retests;
 $('workflowDeveloper').value=w.default_developer||'';
 const locked=d.projectRole!=='PROJECT_MANAGER';
 f.querySelectorAll('input,select,button').forEach(x=>x.disabled=locked);
}
async function loadInventory(){const project=requireProject();const [inventory,audit,repairMemory]=await Promise.all([api('/api/projects/'+encodeURIComponent(project)+'/test-inventory'),api('/api/projects/'+encodeURIComponent(project)+'/audit'),api('/api/projects/'+encodeURIComponent(project)+'/repair-memory?scope='+(state.learningView||'project'))]);$('inventoryCases').innerHTML=inventory.cases.map(x=>'<tr><td>'+(x.story_reference?'<span class="tn-chip-ref">'+esc(x.story_reference)+'</span>':'<span class="tn-chip-none">Unlinked</span>')+'</td><td><span class="tn-case-title">'+esc(x.title)+'</span><div><span class="tn-case-id">'+esc(x.external_case_id)+'</span></div></td><td data-sort="'+(/^ai/i.test(x.source||'')?'AI':'Manual')+'">'+sourceTag(x.source)+'</td><td data-sort="'+(x.target_type==='REST'?'API':'Website')+'">'+(x.target_type==='REST'?'<span class="tn-src tn-src-api">API</span>':'<span class="tn-src tn-src-web">Website</span>')+'</td><td>'+esc((x=>/^(ui|api)$/i.test(String(x||''))?String(x).toUpperCase():x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—')(x.test_category))+'</td><td>'+esc((x=>x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—')(x.type))+'</td><td data-sort="'+esc({CRITICAL:4,HIGH:3,MEDIUM:2,LOW:1}[String(x.priority||'').toUpperCase()]||0)+'">'+priorityTag(x.priority)+'</td><td data-sort="'+esc(x.created_at||'')+'">'+personCell(x.created_by_name,x.created_at)+'</td><td data-sort="'+esc(x.updated_at||x.created_at||'')+'">'+personCell(x.updated_by_name,x.updated_at||x.created_at)+'</td><td><span class="tn-session-id" title="'+esc(x.session_id)+'">'+esc(x.session_id)+'</span></td></tr>').join('')||'<tr><td colspan="10" class="tn-empty">No cases yet.</td></tr>';if($('inventoryStories'))$('inventoryStories').innerHTML=inventory.stories.map(x=>'<tr><td>'+esc(x.reference_no||'')+' · '+esc(x.title)+'</td><td>'+x.generation_count+'</td><td>'+x.case_count+'</td><td>'+x.execution_count+'</td></tr>').join('')||'<tr><td colspan="4">No stories yet.</td></tr>';renderLearning(repairMemory.repairs||[]);$('inventoryAudit').innerHTML=audit.events.map(x=>'<tr><td><span class="tn-event">'+esc(auditLabel(x.event_type))+'</span></td><td>'+esc(auditDetails(x))+'</td><td>'+(x.actor_name?'<span class="tn-who">'+esc(x.actor_name)+'</span>':'<span class="tn-muted" title="No user was recorded for this event">System</span>')+'</td><td data-sort="'+esc(x.created_at||'')+'">'+dateTime(x.created_at)+'</td></tr>').join('')||'<tr><td colspan="4" class="tn-empty">No recorded audit events yet.</td></tr>';}
// Project teams (option B): teams belong to the project; each member has one team, chosen in the members table.
async function loadTeams(){
 const project=requireProject();
 const [teams,assignees,mt]=await Promise.all([api('/api/projects/'+encodeURIComponent(project)+'/project-teams'),api('/api/projects/'+encodeURIComponent(project)+'/team-assignees'),api('/api/projects/'+encodeURIComponent(project)+'/member-teams').catch(()=>({memberships:[]}))]);
 state.memberTeams={};for(const m of mt.memberships||[])(state.memberTeams[m.user_id]=state.memberTeams[m.user_id]||[]).push(m);
 $('teamManageLink').hidden=!state.user||String(state.user.role||'').toUpperCase()!=='ADMIN';
 state.projectTeams=teams.teams||[];
 state.teamOfUser={};for(const m of teams.memberships||[])state.teamOfUser[m.user_id]=m.team_id;
 state.hasTeams=state.projectTeams.some(t=>t.member_count>0); // the assignment rule applies once teams have members
 renderTeam();renderTeamList();
 if($('newTaskAssignee'))$('newTaskAssignee').innerHTML='<option value="">Unassigned</option>'+(assignees.users||[]).map(u=>'<option value="'+esc(u.id)+'">'+esc(u.display_name)+'</option>').join('');
}
// Teams of this project, as saved in the DB (every project has QA team, Development team, Project management, Observers).
function teamChoices(){
 return (state.projectTeams||[]).map(t=>({id:t.id,name:t.name}));
}
// Returns a saved team id; creates the ready-made team first if needed.
async function ensureTeamId(value){
 if(!value||!String(value).startsWith('new:'))return value||null;
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/project-teams',{method:'POST',body:JSON.stringify({name:String(value).slice(4)})});
 return d.team?.id||null;
}
// Teams popup: pick a team from the dropdown, then see / add / remove its members; or create a new team.
function renderTeamList(){
 const picker=$('teamPicker');if(!picker)return;
 const teams=state.projectTeams||[],choices=teamChoices();
 if(state.selectedTeamId&&!choices.some(t=>t.id===state.selectedTeamId))state.selectedTeamId='';
 picker.innerHTML='<option value="">Select a team</option>'+choices.map(t=>'<option value="'+esc(t.id)+'"'+(t.id===state.selectedTeamId?' selected':'')+'>'+esc(t.name)+'</option>').join('');
 const team=choices.find(t=>t.id===state.selectedTeamId),detail=$('teamDetail');
 detail.hidden=!team;
 if(!team)return;
 const members=state.context?.members||[],inTeam=members.filter(m=>state.teamOfUser?.[m.user_id]===team.id);
 $('teamMemberCount').textContent=inTeam.length;
 $('teamMemberList').innerHTML=inTeam.map(m=>'<div class="tn-team-member"><span class="tn-row-person tn-person-sm"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(m.display_name||m.email))+'</span><strong>'+esc(m.display_name)+'</strong></span><select class="form-select form-select-sm tn-move-team" data-member-role="'+esc(m.user_id)+'" aria-label="Project role of '+esc(m.display_name)+'">'+Object.entries(ROLE_LABELS).map(([k,l])=>'<option value="'+k+'"'+(k===m.project_role?' selected':'')+'>'+esc(l)+'</option>').join('')+'</select>'+'<select class="form-select form-select-sm tn-move-team" data-team-move-member="'+esc(m.user_id)+'" aria-label="Move '+esc(m.display_name)+' to another team"><option value="">Move to…</option>'+teams.filter(t=>t.id!==team.id).map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('')+'</select>'+'</div>').join('')||'<div class="tn-empty">No members in this team yet. Use + Add member, or move someone here from another team.</div>';
}
document.addEventListener('change',async e=>{
 const mv=e.target.closest('[data-team-move-member]');if(!mv||!mv.value)return;
 try{await api('/api/projects/'+encodeURIComponent(state.projectId)+'/members/'+encodeURIComponent(mv.dataset.teamMoveMember)+'/team',{method:'PUT',body:JSON.stringify({teamId:mv.value})});notice('Moved to '+mv.selectedOptions[0].text+'.','success');await loadTeams();}
 catch(err){notice(err.message);}
});
document.addEventListener('change',e=>{
 if(e.target.id!=='teamPicker')return;
 $('teamAddForm').hidden=true;
 state.selectedTeamId=e.target.value;renderTeamList();
});
document.addEventListener('click',async e=>{
 const project=state.projectId;
 if(e.target.closest('#teamNewBtn')){$('teamAddForm').hidden=false;$('teamAddForm').elements.name.focus();return;}
 if(e.target.closest('#teamAddCancel')){$('teamAddForm').hidden=true;$('teamAddForm').reset();renderTeamList();return;}
});
// Members table: role and team are labels; teams are changed in the Teams popup.
function teamCell(m){
 const list=state.memberTeams?.[m.user_id]||[];
 if(!list.length)return '<span class="tn-muted">No team</span>';
 return list.map(t=>'<span class="tn-team-chip'+(t.assigned?'':' muted')+'" title="'+(t.assigned?'Team assigned to this project':'Company team (not assigned to this project)')+'">'+esc(t.name)+'</span>').join(' ');
}
function roleCell(m){
 return '<span class="tn-role-chip role-'+esc(m.project_role||'')+'">'+esc(ROLE_LABELS[m.project_role]||m.project_role||'Member')+'</span>';
}
document.addEventListener('change',async e=>{
 const team=e.target.closest('[data-member-team]'),role=e.target.closest('[data-member-role]');if(!team&&!role)return;
 const project=requireProject();
 try{
  if(team){await api('/api/projects/'+encodeURIComponent(project)+'/members/'+encodeURIComponent(team.dataset.memberTeam)+'/team',{method:'PUT',body:JSON.stringify({teamId:await ensureTeamId(team.value)})});notice('Team updated.','success');await loadTeams();}
  else{await api('/api/projects/'+encodeURIComponent(project)+'/members/'+encodeURIComponent(role.dataset.memberRole),{method:'PATCH',body:JSON.stringify({projectRole:role.value})});notice('Role updated.','success');await loadWorkspace();await loadTeams();}
 }catch(err){notice(err.message);await loadTeams().catch(()=>{});}
});
document.addEventListener('submit',async e=>{
 if(e.target.id!=='teamAddForm')return;e.preventDefault();
 try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/project-teams',{method:'POST',body:JSON.stringify({name:e.target.elements.name.value.trim()})});e.target.reset();e.target.hidden=true;state.selectedTeamId=d.team?.id||'';notice('Team created. Now add members to it.','success');await loadTeams();}
 catch(err){notice(err.message);}
});
// Team column: the project teams a member belongs to (from team_members).
function teamChips(userId){
 const names=state.teamsByUser?.[userId]||[];
 if(!names.length)return '<span class="tn-muted">'+(state.hasTeams?'No team (cannot be assigned tasks)':'—')+'</span>';
 return names.map(n=>'<span class="tn-team-chip">'+esc(String(n).replace(/^[A-Z0-9-]+ \/ /,''))+'</span>').join(' ');
}
// Team tab -> Task assignment rules: per kind of failed task, the role (and optionally the team) the system assigns it to.
const RULE_ROLES=[['DEVELOPER','Developer'],['QA','QA'],['PROJECT_MANAGER','Project Manager']];
let rulesInfo=null;
async function loadRules(){
 const pid=state.projectId;
 $('rulesBody').innerHTML='<tr><td colspan="4" class="tn-empty">Loading…</td></tr>';$('rulesSave').hidden=true;
 try{const d=await api('/api/projects/'+encodeURIComponent(pid)+'/assignment-rules');if(pid!==state.projectId)return;rulesInfo=d;}
 catch(err){rulesInfo=null;$('rulesBody').innerHTML='<tr><td colspan="4" class="text-danger">Could not load the rules: '+esc(err.message)+'</td></tr>';$('rulesSave').hidden=true;return;}
 renderRules();
}
function renderRules(){
 const d=rulesInfo;if(!d)return;
 const roleName=v=>(RULE_ROLES.find(r=>r[0]===v)||[v,v])[1];
 $('rulesBody').innerHTML=d.rules.map(r=>{
  const team=d.canEdit?'<select class="form-select form-select-sm" data-rule-team="'+esc(r.reason)+'" aria-label="Team for '+esc(r.label)+'"><option value="">Team that handles this test type</option>'+d.teams.map(t=>'<option value="'+esc(t.id)+'"'+(String(t.id)===String(r.teamId||'')?' selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select>':esc(r.teamName||'Team that handles this test type');
  const role=d.canEdit?'<select class="form-select form-select-sm" data-rule-role="'+esc(r.reason)+'" aria-label="Role for '+esc(r.label)+'">'+RULE_ROLES.map(([v,l])=>'<option value="'+v+'"'+(v===r.role?' selected':'')+'>'+l+(v===r.defaultRole?' (default)':'')+'</option>').join('')+'</select>':esc(roleName(r.role));
  return '<tr><td><strong>'+esc(r.label)+'</strong></td><td>'+team+'</td><td>'+role+'</td>'+(r.custom?updatedCell(r.updatedByName,r.updatedAt):'<td><span class="tn-muted">Default</span></td>')+'</tr>';
 }).join('');
 $('rulesSave').hidden=!d.canEdit;$('rulesSave').disabled=true;
 $('rulesNote').textContent=d.canEdit?'New failed tasks follow these rules.':'Only the project manager can change these rules.';
}
$('rulesOpen')?.addEventListener('click',()=>{$('rulesDialog').showModal();loadRules();});
['rulesClose','rulesCancel'].forEach(id=>$(id)?.addEventListener('click',()=>$('rulesDialog').close()));
document.addEventListener('change',e=>{if(e.target.closest('[data-rule-team],[data-rule-role]'))$('rulesSave').disabled=false;});
$('rulesSave')?.addEventListener('click',async()=>{
 const btn=$('rulesSave');btn.disabled=true;
 const rules=(rulesInfo?.rules||[]).map(r=>({reason:r.reason,role:document.querySelector('[data-rule-role="'+r.reason+'"]')?.value||r.role,teamId:document.querySelector('[data-rule-team="'+r.reason+'"]')?.value||null}));
 try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/assignment-rules',{method:'PUT',body:JSON.stringify({rules})});rulesInfo=d;renderRules();$('rulesDialog').close();notice(d.changed?'Saved. New failed tasks follow these rules.':'Nothing changed.','success');}
 catch(err){notice(err.message);btn.disabled=false;}
});
function renderTeam(){
 $('teamBody').innerHTML=state.context.members.map(m=>'<tr><td><span class="tn-row-person tn-person-sm"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(m.display_name||m.email))+'</span><span><strong>'+esc(m.display_name)+'</strong><span class="tn-member-email">'+esc(m.email)+'</span></span></span></td><td>'+roleCell(m)+'</td><td>'+teamCell(m)+'</td>'+createdCell(m.added_by_name,m.created_at)+'<td><span class="tn-icon-actions">'+(state.view==='teams'&&state.context?.projectRole==='PROJECT_MANAGER'?actionIcon('remove','data-remove-project-member="'+esc(m.user_id)+'"','Remove project member '+m.display_name):'')+'</span></td></tr>').join('')||'<tr><td colspan="5" class="tn-empty">No members.</td></tr>';
 const list=state.users||state.context.members;
 state.accountRoles={};for(const x of list)state.accountRoles[x.id||x.user_id]=accountProjectRole(x);
 $('memberUser').innerHTML='<option value="">Select user</option>'+list.map(x=>'<option value="'+esc(x.id||x.user_id)+'">'+esc(x.displayName||x.display_name||x.email)+'</option>').join('');
 if($('memberProject'))$('memberProject').innerHTML=(state.projects||[]).map(p=>'<option value="'+esc(p.id)+'"'+(p.id===state.projectId?' selected':'')+'>'+esc(p.name)+'</option>').join('');
 showMemberRole();fillMemberTeams($('memberProject')?.value||state.projectId);
 if($('newTaskAssignee'))$('newTaskAssignee').innerHTML='<option value="">Unassigned</option>'+state.context.members.map(m=>'<option value="'+esc(m.user_id)+'">'+esc(m.display_name)+'</option>').join('');
 $('workflowDeveloper').innerHTML='<option value="">Manual assignment</option>'+state.context.members.filter(m=>m.project_role==='DEVELOPER').map(m=>'<option value="'+esc(m.user_id)+'">'+esc(m.display_name)+'</option>').join('');
 renderDetailTeam();
}
// Project details page: read-only environments and team, plus the "Start testing this project" box.
function renderDetailEnvironments(c){
 const box=$('detailEnvironments');if(!box)return;
 if($('detailEnvManage'))$('detailEnvManage').href=projectRoute(state.projectId,'environments');
 box.innerHTML=c.environments.map(e=>'<div class="tn-env-row'+(e.is_active===false?' is-disabled':'')+'"><div><div class="tn-env-name">'+esc(e.name)+(e.is_default?'<span class="tn-chip tn-chip-blue">Default</span>':'')+(e.is_active===false?'<span class="tn-chip">Disabled</span>':'')+'</div><div class="tn-env-meta">'+(e.stage_type?codeLabel(e.stage_type)+' · ':'')+esc(e.base_url)+'</div></div><span class="tn-env-login'+(e.login_required?' is-on':'')+'">'+(e.login_required?'Login ✓'+(e.test_user_count>1?' · '+e.test_user_count+' users':''):'No login')+'</span></div>').join('')||'<div class="tn-muted">No environment configured yet.</div>';
}
const ROLE_LABELS={PROJECT_MANAGER:'Project manager',QA:'QA',DEVELOPER:'Developer',VIEWER:'Viewer'};
function initialsOf(name){return String(name||'?').split(/[\s@._-]+/).filter(Boolean).slice(0,2).map(x=>x[0].toUpperCase()).join('')||'?';}
function renderDetailTeam(){
 const box=$('detailTeam');if(!box)return;
 const members=state.context?.members||[];
 const person=(m,i)=>'<div class="tn-person"><span class="tn-avatar tn-avatar-'+(i%4)+'" aria-hidden="true">'+esc(initialsOf(m.display_name||m.email))+'</span><div><div class="tn-person-name">'+esc(m.display_name||m.email)+'</div><div class="tn-person-role">'+esc(ROLE_LABELS[m.project_role]||m.project_role||'Member')+'</div></div></div>';
 const LIMIT=5,showAll=box.dataset.showAll==='true'||members.length<=LIMIT;
 box.innerHTML=(showAll?members:members.slice(0,LIMIT)).map(person).join('')||'<div class="tn-muted">No members.</div>';
 if(members.length>LIMIT){
  const more=document.createElement('button');more.type='button';more.className='tn-show-more';
  more.textContent=showAll?'Show less':'Show all '+members.length+' members';
  more.onclick=()=>{box.dataset.showAll=String(!showAll);renderDetailTeam();};
  box.append(more);
 }
}
// Last 5 runs on the project details page (newest first).
function renderRecentRuns(c){
 const box=$('detailRecentRuns');if(!box)return;
 const runs=(c.runs||[]).slice(0,5);
 box.innerHTML=runs.map(r=>{
  const passed=Number(r.passed||0),failed=Number(r.failed||0),total=passed+failed,rate=total?Math.round(100*passed/total):0;
  return '<div class="tn-run-row"><div><div class="tn-run-title">Run #'+esc(r.run_number)+(r.environment?' · '+esc(r.environment):'')+'</div><div class="tn-muted">'+esc(dateTime(r.completed_at))+(r.executed_by_name?' · '+esc(r.executed_by_name):'')+'</div></div>'
   +'<div class="tn-run-result"><span class="tn-run-bar" aria-hidden="true"><span style="width:'+rate+'%"></span></span><span class="tn-run-counts"><b class="tn-pass">'+passed+' passed</b>'+(failed?' · <b class="tn-fail">'+failed+' failed</b>':'')+'</span></div></div>';
 }).join('')||'<div class="tn-empty-inline">No test runs yet. Use <strong>Start Testing</strong> above to run this project&#39;s first tests.</div>';
}
function renderStartCard(c){
 const env=$('startEnvironment'),story=$('startStory');if(!env||!story)return;
 const previousEnv=env.value,previousStory=story.value;
 env.innerHTML=c.environments.filter(e=>e.is_active!==false).map(e=>'<option value="'+esc(e.id)+'"'+(e.is_default?' selected':'')+'>'+esc(e.name)+(e.is_default?' (default)':'')+'</option>').join('')||'<option value="">Project target URL</option>';
 story.innerHTML='<option value="">Whole project scope</option>'+c.stories.map(s=>'<option value="'+esc(s.id)+'" data-ref="'+esc(s.reference_no||'')+'">'+esc(s.title||s.reference_no||'Story')+'</option>').join('');
 if([...env.options].some(o=>o.value===previousEnv))env.value=previousEnv;
 if([...story.options].some(o=>o.value===previousStory))story.value=previousStory;
 env.onchange=story.onchange=syncStartButton;
 setupStoryPicker();
 syncScopeChoice();
 syncStartButton();
}
// Story box on the Start testing card: opens a searchable popup listing "Whole project scope" and every story.
// The hidden #startStory select holds the chosen story, so starting a test works as before.
const storyPicker={stats:null,picked:'',rows:[]};
function syncScopeChoice(){
 const select=$('startStory');if(!select||!$('storyBoxText'))return;
 const story=select.value?select.selectedOptions[0]:null;
 $('storyBoxText').textContent=story?((story.dataset.ref?story.dataset.ref+' · ':'')+story.textContent):'Whole project scope';
 $('storyBox').title=$('storyBoxText').textContent;
}
function setStartStory(id){const select=$('startStory');select.value=id;select.dispatchEvent(new Event('change'));syncScopeChoice();}
async function openStoryPicker(){
 const dialog=$('storyPicker');
 storyPicker.picked=$('startStory').value;
 $('storyPickerSearch').value='';
 renderStoryPicker();
 dialog.showModal();
 $('storyPickerSearch').focus();
 // Test case and run counts per story (loaded once per project).
 if(!storyPicker.stats||storyPicker.stats.project!==state.projectId){
  try{const inv=await api('/api/projects/'+encodeURIComponent(state.projectId)+'/test-inventory');storyPicker.stats={project:state.projectId,byId:Object.fromEntries((inv.stories||[]).map(x=>[x.id,x]))};renderStoryPicker();}catch{/* counts are optional */}
 }
}
function closeStoryPicker(){$('storyPicker').close();syncScopeChoice();}
function renderStoryPicker(){
 const q=$('storyPickerSearch').value.trim().toLowerCase();
 const all=[...$('startStory').options].map(o=>({id:o.value,ref:o.dataset.ref||'',title:o.value?o.textContent:'Whole project scope',whole:!o.value}));
 const rows=all.filter(r=>!q||(r.ref+' '+r.title).toLowerCase().includes(q));
 const storyCount=all.length-1;
 const LIMIT=50,shown=rows.slice(0,LIMIT),stats=storyPicker.stats?.byId||{};
 storyPicker.rows=shown;
 $('storyPickerBody').innerHTML=shown.map(r=>{const st=stats[r.id];return '<tr class="tn-pick-row'+(r.whole?' tn-pick-whole':'')+(r.id===storyPicker.picked?' picked':'')+'" data-pick-story="'+esc(r.id)+'" tabindex="0" aria-selected="'+(r.id===storyPicker.picked)+'"><td class="tn-muted">'+(r.whole?'All':esc(r.ref||'—'))+'</td><td><strong>'+esc(r.title)+'</strong>'+(r.whole?'<div class="tn-muted">Uses the project requirements, not one story</div>':'')+'</td><td>'+(r.whole?'—':st?esc(st.case_count):'…')+'</td><td>'+(r.whole?'—':st?esc(st.execution_count):'…')+'</td></tr>';}).join('')
  ||'<tr><td colspan="4" class="tn-empty">No stories match “'+esc(q)+'”.</td></tr>';
 if(!storyCount&&!q)$('storyPickerBody').insertAdjacentHTML('beforeend','<tr><td colspan="4" class="tn-empty">This project has no stories yet. Add one on the <a href="#" data-goto-stories>Stories</a> tab.</td></tr>');
 $('storyPickerCount').textContent=rows.length>LIMIT?'Showing '+LIMIT+' of '+rows.length+' · refine your search':storyCount+' '+(storyCount===1?'story':'stories');
}
function setupStoryPicker(){
 const dialog=$('storyPicker');if(!dialog||dialog.dataset.ready)return;dialog.dataset.ready='1';
 $('storyBox').addEventListener('click',openStoryPicker);
 $('storyPickerSearch').addEventListener('input',renderStoryPicker);
 $('storyPickerSearch').addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();$('storyPickerBody').querySelector('[data-pick-story]')?.focus();}});
 const confirm=()=>{setStartStory(storyPicker.picked);dialog.close();$('storyBox').focus();};
 $('storyPickerSelect').addEventListener('click',confirm);
 dialog.addEventListener('click',e=>{
  if(e.target.closest('[data-close-picker]')||e.target===dialog){closeStoryPicker();return;}
  if(e.target.closest('[data-goto-stories]')){e.preventDefault();closeStoryPicker();show('stories');return;}
  const row=e.target.closest('[data-pick-story]');
  if(row){storyPicker.picked=row.dataset.pickStory;renderStoryPicker();$('storyPickerBody').querySelector('[data-pick-story="'+CSS.escape(storyPicker.picked)+'"]')?.focus();}
 });
 dialog.addEventListener('dblclick',e=>{const row=e.target.closest('[data-pick-story]');if(row){storyPicker.picked=row.dataset.pickStory;confirm();}});
 dialog.addEventListener('keydown',e=>{
  const row=e.target.closest?.('[data-pick-story]');if(!row)return;
  if(e.key==='Enter'){e.preventDefault();storyPicker.picked=row.dataset.pickStory;confirm();}
  else if(e.key===' '){e.preventDefault();storyPicker.picked=row.dataset.pickStory;renderStoryPicker();$('storyPickerBody').querySelector('[data-pick-story="'+CSS.escape(storyPicker.picked)+'"]')?.focus();}
  else if(e.key==='ArrowDown'){e.preventDefault();row.nextElementSibling?.focus();}
  else if(e.key==='ArrowUp'){e.preventDefault();(row.previousElementSibling||$('storyPickerSearch')).focus();}
 });
 dialog.addEventListener('close',()=>syncScopeChoice());
}
// The shared testing launcher reads these attributes: a story start or a whole-project start, plus the chosen environment.
// API testing story: Start Testing opens the REST API testing page with the project and story already chosen.
document.addEventListener('click',e=>{const b=e.target.closest('[data-start-api-story]');if(!b)return;e.preventDefault();window.location.href='/rest.html?projectId='+encodeURIComponent(state.projectId||'')+'&storyId='+encodeURIComponent(b.dataset.startApiStory);});
function syncStartButton(){
 const button=$('startProjectTesting');if(!button)return;
 const storyId=$('startStory').value;
 button.removeAttribute('data-start-project');button.removeAttribute('data-start-story');
 button.removeAttribute('data-start-api-story');
 const apiStory=storyId&&(state.context?.stories||[]).some(s=>String(s.id)===String(storyId)&&Array.isArray(s.story_types)&&s.story_types.includes('API'));
 if(apiStory)button.setAttribute('data-start-api-story',storyId);else if(storyId)button.setAttribute('data-start-story',storyId);else button.setAttribute('data-start-project',state.projectId||'');
 button.dataset.environmentId=$('startEnvironment').value||'';
}
async function fetchDirectory(){
 try{const r=await api('/api/projects/'+encodeURIComponent(requireProject())+'/user-directory');state.users=r.users||[];renderTeam();}catch{state.users=null;renderTeam();}
}
let taskOpenSerial=0;
// Task popup layout: the essentials first (details, start/retest, linked test cases); the rest folded under "More".
// Only moves the existing sections, so every task action keeps working as before.
function arrangeTaskPopup(){
 const drawer=$('taskDrawer'),body=drawer?.querySelector(':scope > .p-4');if(!body||body.dataset.arranged)return;
 body.dataset.arranged='1';
 const kids=[...body.children],linkedHead=kids.find(k=>k.tagName==='H3'&&/Linked test cases/i.test(k.textContent));
 const linkForm=$('testLinkForm'),keep=new Set([$('drawerInfo'),$('taskStartTest')?.parentElement]);
 if(linkedHead){let n=linkedHead.previousElementSibling?.classList.contains('tn-divider')?linkedHead.previousElementSibling:linkedHead;for(;n;n=n.nextElementSibling){keep.add(n);if(n===linkForm)break;}}
 // No "More" section: every part stays in order; Edit ends with one Cancel / Save bar.
 const bar=document.createElement('div');bar.className='tn-task-savebar';
 bar.innerHTML='<button type="button" class="btn btn-outline-secondary tn-btn" id="cancelTaskEdit">Cancel</button><button type="button" class="btn btn-primary tn-btn" id="saveTaskEdit">Save</button>';
 body.appendChild(bar);
 // "Retest this task" next to "Start test"; "retest with child tasks" stays under More.
 const retest=$('retestOne');if(retest)$('taskStartTest').parentElement.appendChild(retest);
 const eyebrow=drawer.querySelector('.tn-card-head .tn-eyebrow');if(eyebrow)eyebrow.remove();
 const close=$('closeTask');if(close){close.textContent='×';close.className='tn-dialog-close';close.setAttribute('aria-label','Close task');}
}
async function openTask(id,mode){
 // 👁 opens the task read-only; ✏ opens it with the edit controls. Reloading the same task (after a save) keeps its mode.
 {const dr=$('taskDrawer');mode=mode||(dr&&String(state.taskId)===String(id)&&dr.classList.contains('open')!==false&&dr.dataset.mode)||'view';if(dr){dr.classList.toggle('tn-task-viewonly',mode!=='edit');dr.dataset.mode=mode;}}
 arrangeTaskPopup();
 // Activity history starts folded each time a task opens (click its heading to show it).
 $('taskDrawer')?.classList.remove('tn-history-open');
 // View shows everything, so the More section is open; Edit keeps it folded.
 {const more=document.querySelector('#taskDrawer .tn-task-more');if(more)more.open=mode!=='edit';}
 const serial=++taskOpenSerial;
 const d=await api('/api/work-items/'+encodeURIComponent(id)+'/details');if(serial!==taskOpenSerial)return;state.taskId=id;state.taskRole=d.projectRole;const t=d.task;
 $('taskDrawer').classList.toggle('tn-task-failed',t.origin==='FAILED_TEST');
 const canReview=['PROJECT_MANAGER','QA'].includes(d.projectRole),isManager=d.projectRole==='PROJECT_MANAGER',isDeveloper=d.projectRole==='DEVELOPER';
 $('taskStartTest').disabled=!canReview;
 $('retestOne').disabled=!canReview;$('retestWithChildren').disabled=!canReview;
 $('subtaskForm').querySelectorAll('input,button').forEach(el=>el.disabled=!canReview);
 $('taskDrop').setAttribute('aria-disabled',String(d.projectRole==='VIEWER'));
 $('taskDrop').tabIndex=d.projectRole==='VIEWER'?-1:0;
 $('taskFiles').disabled=d.projectRole==='VIEWER';
 for(const btn of document.querySelectorAll('[data-task-action]'))btn.disabled=!(canReview||(btn.dataset.taskAction==='ETA'&&isDeveloper))||(btn.dataset.taskAction==='DELETE'&&!isManager);
 $('drawerTitle').textContent=t.title;
 $('drawerInfo').innerHTML='<div class="tn-kv"><span>Task no.</span><span>'+taskNo(t.task_number)+'</span></div>'+'<div class="tn-kv"><span>Parent task</span><span>'+(d.parent?'<button class="tn-link" data-task="'+esc(d.parent.id)+'">'+taskNo(d.parent.task_number)+' · '+esc(d.parent.title)+'</button>':'—')+'</span></div>'+'<div class="tn-kv"><span>Story</span><span>'+(d.story?'<button class="tn-link" data-story="'+esc(d.story.id)+'">'+esc(d.story.reference_no+' · '+d.story.title)+'</button>'+(d.story.story_points?' <span class="tn-points">'+Number(d.story.story_points)+' pts</span>':''):'—')+'</span></div>'+'<div class="tn-kv"><span>Type / Priority</span><span>'+esc(workTypeLabel(t.work_type))+' / '+priorityTag(t.priority)+'</span></div>'+(['FAILED_TEST','CODE_FINDING'].includes(t.origin)?'<div class="tn-kv"><span>Team / Role</span><span>'+display((state.tasks||[]).find(x=>x.id===t.id)?.team_name)+(t.assigned_role?' · '+esc(ROLE_NAMES[t.assigned_role]||t.assigned_role):'')+(t.assigned_by_system?' <span class="tn-muted">(assigned by system)</span>':'')+'</span></div>':'')+'<div class="tn-kv"><span>Assigned to</span><span>'+display((state.tasks||[]).find(x=>x.id===t.id)?.assigned_to_name)+(t.assigned_role?' · '+esc(ROLE_NAMES[t.assigned_role]||t.assigned_role):'')+'</span></div><div class="tn-kv"><span>Status</span><span>'+statusTag(t.status)+'</span></div><div class="tn-kv"><span>Start date</span><span>'+(t.start_at?date(t.start_at):'—')+'</span></div><div class="tn-kv"><span>Due date</span><span>'+(t.due_at?date(t.due_at):'—')+'</span></div><div class="tn-kv"><span>Story points</span><span>'+(t.story_points?Number(t.story_points)+' pts':'—')+'</span></div><div class="tn-kv tn-task-viewrow"><span>Progress</span><span>'+Number(t.progress_percent||0)+'%'+(t.time_spent_minutes?' · time spent '+esc(hoursText(t.time_spent_minutes)):'')+'</span></div>'+(t.closed_at?'<div class="tn-kv"><span>Closed</span><span>'+dateTime(t.closed_at)+(t.closed_by_name?' · by '+esc(t.closed_by_name):'')+'</span></div>':'')+'<div id="taskFailureBox"></div>'+(t.origin==='CODE_FINDING'?'':'<p class="tn-info mt-3">'+display(t.description)+'</p>')+'<div class="tn-task-edit"><div class="tn-edit-grid"><div class="tn-edit-field tn-edit-full"><label class="form-label" for="taskAssignee">Assigned to</label><input id="taskAssignee" class="form-control" placeholder="Search by name or role"></div><div class="tn-edit-field"><label class="form-label" for="taskParentSearch">Parent task (optional)</label><input id="taskParentSearch" class="form-control" placeholder="Search by task number or title"></div><div class="tn-edit-field"><label class="form-label" for="taskStorySearch">Story (optional)</label><input id="taskStorySearch" class="form-control" placeholder="Search by story number or title"><div class="tn-muted tn-edit-hint" id="taskStoryPoints">'+(d.story?.story_points?'Story points: '+Number(d.story.story_points):'')+'</div></div><div class="tn-edit-field tn-edit-third"><label class="form-label" for="taskStatusChange">Status</label><select id="taskStatusChange" class="form-select">'+['PENDING','IN_PROGRESS','ON_HOLD','READY_FOR_RETEST','COMPLETED','CANCELLED'].map(v=>'<option value="'+v+'"'+(v===t.status?' selected':'')+'>'+(TASK_STATUS_LABELS[v]||v)+'</option>').join('')+'</select></div><div class="tn-edit-field tn-edit-third"><label class="form-label" for="taskStartDate">Start date</label><input id="taskStartDate" type="date" class="form-control" value="'+(t.start_at?new Date(new Date(t.start_at).getTime()-new Date(t.start_at).getTimezoneOffset()*60000).toISOString().slice(0,10):'')+'"></div><div class="tn-edit-field tn-edit-third"><label class="form-label" for="taskDueDate">Due date</label><input id="taskDueDate" type="date" class="form-control" value="'+(t.due_at?new Date(new Date(t.due_at).getTime()-new Date(t.due_at).getTimezoneOffset()*60000).toISOString().slice(0,10):'')+'"></div><div class="tn-edit-field tn-edit-third"><label class="form-label" for="taskPoints">Story points</label><input id="taskPoints" class="form-control" type="text" inputmode="numeric" maxlength="2" placeholder="Add story points" value="'+(t.story_points?Number(t.story_points):'')+'"></div><div class="tn-edit-field tn-edit-third"><label class="form-label" for="taskProgress">Progress</label><select id="taskProgress" class="form-select">'+[0,10,20,30,40,50,60,70,80,90,100].map(v=>'<option value="'+v+'"'+(v===Math.round(Number(t.progress_percent||0)/10)*10?' selected':'')+'>'+v+'%</option>').join('')+'</select></div><div class="tn-edit-field tn-edit-third"><label class="form-label" for="taskAddHours">Add hours</label><input id="taskAddHours" class="form-control" type="number" min="0" max="24" step="0.25" placeholder="e.g. 1.5"><div class="tn-muted tn-edit-hint" id="taskTimeSpent">Time spent: '+esc(hoursText(t.time_spent_minutes))+'</div></div><div class="tn-edit-field tn-edit-full"><label class="form-label" for="taskEditComment">Comment</label><textarea id="taskEditComment" class="form-control" rows="3" placeholder="What was done, or what is next (optional)"></textarea></div></div></div>'+((t.deferred_until)?'<p class="tn-muted mt-2">Deferred until '+dateTime(t.deferred_until)+' · '+esc(t.deferred_reason||'')+'</p>':'');
 if($('saveTaskEdit'))Object.assign($('saveTaskEdit').dataset,{origAssignee:t.assigned_to||'',origStatus:t.status,origProgress:String(Math.round(Number(t.progress_percent||0)/10)*10),origParent:t.parent_work_item_id||'',origStory:t.story_id||'',origDue:$('taskDueDate')?.value||'',origStart:$('taskStartDate')?.value||'',origPoints:t.story_points?String(t.story_points):''});
 if($('taskAssignee'))$('taskAssignee').disabled=d.projectRole!=='PROJECT_MANAGER';
 {const all=state.tasks||[],kids=new Set([t.id]);let grew=true;while(grew){grew=false;for(const x of all)if(x.parent_work_item_id&&kids.has(x.parent_work_item_id)&&!kids.has(x.id)){kids.add(x.id);grew=true;}}
  state.parentChoices=all.filter(x=>!x.deleted_at&&x.task_number&&!kids.has(x.id)).sort((a,b)=>a.task_number-b.task_number).map(x=>({id:x.id,label:taskNo(x.task_number)+' · '+x.title}));
  state.storyChoices=(state.context?.stories||[]).map(x=>({id:x.id,label:(x.reference_no?x.reference_no+' · ':'')+x.title}));
  state.assigneeChoices=(state.context?.members||[]).filter(m=>m.project_role&&m.project_role!=='VIEWER').map(m=>({id:m.user_id,label:m.display_name+' · '+(ROLE_NAMES[m.project_role]||m.project_role)}));
  window.TNPick.attach($('taskAssignee'),state.assigneeChoices,{value:t.assigned_to||''});
  window.TNPick.attach($('taskParentSearch'),state.parentChoices,{value:t.parent_work_item_id||''});
  window.TNPick.attach($('taskStorySearch'),state.storyChoices,{value:t.story_id||''});
  const canLink=['PROJECT_MANAGER','QA'].includes(d.projectRole);['taskParentSearch','taskStorySearch'].forEach(x=>{if($(x))$(x).disabled=!canLink;});}
 {const canProgress=['PROJECT_MANAGER','QA'].includes(d.projectRole)||String(t.assigned_to||'')===String(state.user?.id||state.user?.sub||'');['taskProgress','taskAddHours'].forEach(x=>{if($(x))$(x).disabled=!canProgress;});}
 if(t.origin==='ACCESSIBILITY_FINDING'){
  // Accessibility is about pages, not stories: the task shows its pages and rule; Edit has no Story field.
  const m=t.metadata||{},kv=[...$('drawerInfo').querySelectorAll('.tn-kv')].find(k=>k.firstElementChild?.textContent==='Story');
  if(kv)kv.outerHTML='<div class="tn-kv"><span>Pages</span><span>'+((m.pages||[]).map(p=>'<code>'+esc(p)+'</code>').join(', ')||'—')+(m.environment?' <span class="tn-muted">· '+esc(m.environment)+'</span>':'')+'</span></div>'
   +'<div class="tn-kv"><span>Rule</span><span>'+esc(m.rule||'—')+(m.wcag?.length?' · WCAG '+esc(m.wcag.join(', ')):'')+(m.level?' · '+esc(m.level):'')+'</span></div>';
  const sf=$('taskStorySearch')?.closest('.tn-edit-field');if(sf)sf.style.display='none';
 }
 // Jira issue of the task (only when the project is connected to Jira).
 if(jiraInfo?.projectId!==state.projectId)await loadJira();
 {const row=jiraTaskRow(t,d.projectRole,mode==='edit');if(row){const kvs=[...$('drawerInfo').querySelectorAll('.tn-kv')];const after=kvs.find(k=>k.firstElementChild?.textContent==='Rule')||kvs.find(k=>k.firstElementChild?.textContent==='Story')||kvs[kvs.length-1];if(after)after.insertAdjacentHTML('afterend',row);else $('drawerInfo').insertAdjacentHTML('beforeend',row);}}
 loadTaskFailure(t).catch(err=>{if($('taskFailureBox'))$('taskFailureBox').innerHTML='<p class="tn-muted">Failure details are not available: '+esc(err.message)+'</p>';});
 if(t.origin==='CODE_FINDING')loadTaskCodeProblem(t).catch(err=>{if($('taskFailureBox'))$('taskFailureBox').innerHTML='<p class="tn-muted">Code problem details are not available: '+esc(err.message)+'</p>';});
 $('linkSession').value=t.session_id||'';$('linkCase').value=t.external_case_id||'';
 let availableCases=[];try{availableCases=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/test-cases')).cases||[];}catch(err){console.warn('Case catalog unavailable:',err.message);}
 const choices=[...new Set([t.session_id,...availableCases.map(x=>x.session_id)].filter(Boolean))];
 $('sessionChoices').innerHTML=choices.map(v=>'<option value="'+esc(v)+'"></option>').join('');
 function populateCases(){const sid=$('linkSession').value;const filtered=availableCases.filter(x=>x.session_id===sid);$('caseChoices').innerHTML=filtered.map(x=>'<option value="'+esc(x.external_case_id)+'" label="'+esc(x.title||x.external_case_id)+'"></option>').join('');}
 $('linkSession').oninput=populateCases;populateCases();
 const canLink=['PROJECT_MANAGER','QA'].includes(d.projectRole);$('testLinkForm').querySelectorAll('input,button').forEach(el=>el.disabled=!canLink);await loadTaskLinks(id);
 if($('saveTaskEdit'))$('saveTaskEdit').disabled=d.projectRole==='VIEWER';if(isDeveloper){const complete=$('taskStatusChange').querySelector('option[value="COMPLETED"]');if(complete)complete.disabled=true;}
 $('taskEta').value=t.eta_at?new Date(t.eta_at).toISOString().slice(0,16):'';
 $('taskDeferDate').value=t.deferred_until?new Date(t.deferred_until).toISOString().slice(0,16):'';
 $('taskReason').value='';
 // Subtasks: a table like the other lists (only shown when the task has subtasks).
 $('taskDrawer').classList.toggle('tn-no-subtasks',!d.subtasks.length);
 $('taskDrawer').classList.toggle('tn-no-attachments',!d.attachments.length);
 $('drawerSubtasks').innerHTML=d.subtasks.length?'<div class="tn-scroll"><table class="table tn-table tn-subtask-table"><thead><tr><th>Task no.</th><th>Subtask</th><th>Assigned to</th><th>Status</th><th>Progress</th><th>Created</th><th>Last updated</th></tr></thead><tbody>'+d.subtasks.map(x=>'<tr><td><span class="tn-task-no">'+taskNo(x.task_number)+'</span></td><td><button class="tn-link" data-task="'+esc(x.id)+'">'+esc(x.title)+'</button></td><td>'+(x.assigned_to_name?'<strong>'+esc(x.assigned_to_name)+'</strong>'+(x.assigned_role?'<div class="tn-muted">'+esc(ROLE_NAMES[x.assigned_role]||x.assigned_role)+'</div>':''):'<span class="tn-muted">Not assigned</span>')+'</td><td>'+statusTag(x.status)+'</td><td>'+Number(x.progress_percent||0)+'%'+(x.time_spent_minutes?'<div class="tn-muted">'+esc(hoursText(x.time_spent_minutes))+'</div>':'')+'</td>'+createdCell(x.created_by_name,x.created_at)+updatedCell(x.updated_by_name,x.updated_at,x.created_by_name,x.created_at)+'</tr>').join('')+'</tbody></table></div>':'';
 $('drawerAttachments').innerHTML=d.attachments.map(x=>'<div class="tn-kv"><span>'+date(x.created_at)+'</span><button class="tn-link" data-task-file="'+esc(x.id)+'">'+esc(x.filename)+'</button></div>').join('')||'<p class="tn-muted">No attachments yet.</p>';
 $('drawerComments').innerHTML=d.comments.map(x=>'<div class="tn-comment"><strong>'+esc(x.user_name||'User')+'</strong> <span class="tn-muted">'+dateTime(x.created_at)+'</span><p>'+esc(x.comment)+'</p></div>').join('')||'<p class="tn-muted mt-2">No comments.</p>';
 // Failed-test tasks show their runs, screenshots, video and reports through the Failure section's button, so these two lists are only for other tasks.
 // Code-problem tasks have no test runs either: their scan places are shown in the Code problem section instead.
 const failedTask=t.origin==='FAILED_TEST'||t.origin==='CODE_FINDING'||t.origin==='SECURITY_FINDING'||t.origin==='ACCESSIBILITY_FINDING';
 const history=failedTask?{results:[]}:await api('/api/projects/'+encodeURIComponent(requireProject())+'/task-test-history?taskId='+encodeURIComponent(id));if(serial!==taskOpenSerial)return;
 if(!failedTask)$('drawerInfo').insertAdjacentHTML('beforeend','<h3 class="mt-3">Task test history</h3>'+(history.results.length?history.results.map(r=>'<div class="tn-sub">Run #'+esc(r.run_number)+' · '+esc(r.tester||'Unknown tester')+' · '+dateTime(r.completed_at)+' · '+(r.passed?'Passed':'Failed')+'<div>'+evidenceButtons(r.evidence_json)+'</div></div>').join(''):'<p class="tn-muted">No linked execution history yet.</p>'));
 // Activity history in plain words, one line each (comments too). Only the latest AI line is kept, so repeated AI checks do not fill the list.
 {const labels={JIRA_MOVED:'Moved in Jira',JIRA_NOT_MOVED:'Not moved in Jira',JIRA_CLOSED:'Closed in Jira',JIRA_NOT_CLOSED:'Not closed in Jira',JIRA_BUG_CREATED:'Jira Bug created',JIRA_REOPENED:'Reopened in Jira',JIRA_NOT_REOPENED:'Not reopened in Jira',JIRA_LINKED:'Linked to Jira',JIRA_UNLINKED:'Unlinked from Jira',JIRA_DONE:'Done in Jira',JIRA_COMMENTED:'Result sent to Jira',WORK_ITEM_CREATED:'Task created',WORKFLOW_FAILED_TEST:'Created from failed test',SECURITY_TASK_CREATED:'Created from security finding',SECURITY_REJECTED:'Rejected in Security tab',SECURITY_FIXED:'Fixed',SECURITY_STILL_FOUND:'Still found',TEST_FAILED_AGAIN:'Failed again',TEST_PASSED:'Passed',AI_ROUTED:'AI check',AI_ANALYSED:'AI check',ROUTING_CHANGED:'Team or type changed',PROGRESS_UPDATED:'Progress',COMMENT_ADDED:'Comment',STATUS_CHANGED:'Status changed',WORK_ITEM_ASSIGNED:'Assigned',ASSIGNED:'Assigned',SUBTASK_CREATED:'Subtask added',VERIFIED_RETEST_PASSED:'Closed after passing retest',CODE_TASK_CREATED:'Created from code scan',CODE_DECISION:'Decision',CODE_REJECTED:'Rejected',AI_TASK_WRITTEN:'Written by AI',AI_TASK_CHECKED:'AI checked',CODE_STILL_FOUND:'Still found by scan',CODE_FIXED:'Fixed (checked by scan)',TASK_DELETE:'Deleted',TASK_RESTORE:'Restored',LINKS_CHANGED:'Details changed'};
  let aiSeen=false;const rows=d.history.filter(h=>{if(!/^AI_/.test(h.event_type))return true;if(aiSeen)return false;aiSeen=true;return true;});
  $('drawerHistory').innerHTML=rows.map(h=>'<div class="tn-activity"><strong>'+esc(labels[h.event_type]||titleCase(h.event_type))+'</strong> · '+dateTime(h.created_at)+(h.by_name?' · '+esc(h.by_name):' · System')+(h.comment?' — '+esc(h.comment):'')+'</div>').join('')||'No activity';}
 const related=state.evidence.filter(x=>String(x.session_id)===String(t.session_id)&&String(x.external_case_id)===String(t.external_case_id)).slice(0,2);
 if(related.length&&!failedTask)$('drawerInfo').insertAdjacentHTML('beforeend','<h3 class="mt-3">Run evidence</h3>'+related.map(x=>'<div class="tn-sub">'+(x.passed?'Passed':'Failed')+' · '+dateTime(x.completed_at)+'<div>'+evidenceButtons(x.evidence_json)+'</div></div>').join(''));
 $('taskShade').classList.add('open');$('taskDrawer').classList.add('open');$('taskDrawer').setAttribute('aria-hidden','false');$('closeTask').focus();
}
function closeTask(){taskOpenSerial++;$('taskDrawer').classList.remove('open');$('taskDrawer').setAttribute('aria-hidden','true');$('taskShade').classList.remove('open');state.taskId=null;if(lastTaskTrigger?.isConnected)lastTaskTrigger.focus();}
async function lifecycle(action){
 const id=state.taskId;if(!id)return;
 if(action==='DELETE'&&!await confirmDanger({title:'Delete task?',message:'Do you want to delete this task?',note:'It moves to deleted items and can be restored. It stays in the audit history.',confirmLabel:'Delete task'}))return;
 const body={action,comment:$('taskReason').value};
 if(action==='ETA')body.etaAt=$('taskEta').value?new Date($('taskEta').value).toISOString():null;
 if(action==='DEFER'){body.deferredUntil=$('taskDeferDate').value?new Date($('taskDeferDate').value).toISOString():null;body.reason=$('taskReason').value;}
 await api('/api/work-items/'+encodeURIComponent(id)+'/lifecycle',{method:'PATCH',body:JSON.stringify(body)});
 if(action==='DELETE')closeTask();
 await loadWorkspace();if(state.taskId)await openTask(id);
 notice('Task updated.','success');
}
async function changeTaskStatus(){
 const id=state.taskId;if(!id)return;
 await api('/api/work-items/'+encodeURIComponent(id)+'/status',{method:'PATCH',body:JSON.stringify({status:$('taskStatusChange').value,comment:$('taskReason').value})});
 await loadWorkspace();await openTask(id);notice('Task status saved.','success');
}
async function fileUpload(file,kind,category){
 if(file.size>5*1024*1024 || !file.size)throw Error(file.name+' must be between 1 byte and 5 MB.');
 const allowed=['pdf','doc','docx','xls','xlsx','pptx','png','jpg','jpeg','webp','txt','csv','zip'];
 const ext=(file.name.split('.').pop()||'').toLowerCase();
 if(!allowed.includes(ext))throw Error('Unsupported file type: '+file.name);
 const mime={'pdf':'application/pdf','doc':'application/msword','docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','xls':'application/vnd.ms-excel','xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation','png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp','txt':'text/plain','csv':'text/csv','zip':'application/zip'}[ext];
 const data=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<data.length;i+=32768)binary+=String.fromCharCode.apply(null,data.subarray(i,i+32768));
 const body={filename:file.name,mimeType:mime,base64:btoa(binary)};
 if(kind==='project'){body.category=category||'OTHER';}
 const path=kind==='project'?'/api/projects/'+encodeURIComponent(requireProject())+'/documents':'/api/work-items/'+encodeURIComponent(state.taskId)+'/attachments';
 await api(path,{method:'POST',body:JSON.stringify(body)});
}
async function uploadMany(files,kind,category){
 if(!files.length)return true;
 try{
  if(kind==='task'&&!state.taskId)throw Error('Open a task first.');
  for(const file of files)await fileUpload(file,kind,category);
  await loadWorkspace();
  if(kind==='task'&&state.taskId)await openTask(state.taskId);
  notice(files.length+' file(s) uploaded'+(kind==='project'&&category?' as '+(DOC_CATEGORIES[category]||category):'')+'.','success');
  return true;
 }catch(e){notice(e.message);return false;}
}
function dropZone(zoneId,inputId,kind){
 const zone=$(zoneId),input=$(inputId);
 zone.onclick=()=>{if(zone.getAttribute('aria-disabled')!=='true'&&!needsCategory())input.click();};zone.onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&zone.getAttribute('aria-disabled')!=='true'){e.preventDefault();if(!needsCategory())input.click();}};
 for(const event of ['dragenter','dragover'])zone.addEventListener(event,e=>{e.preventDefault();if(zone.getAttribute('aria-disabled')!=='true')zone.classList.add('drag');});
 for(const event of ['dragleave','drop'])zone.addEventListener(event,e=>{e.preventDefault();zone.classList.remove('drag');});
 const picker=()=>$('detailCategory');
 const category=()=>picker()?.value||'';
 // Project documents need a category chosen on purpose before uploading.
 const needsCategory=()=>{if(kind!=='project'||category())return false;notice('Choose a category before uploading documents.','warning');picker()?.focus();picker()?.classList.add('is-invalid');return true;};
 picker()?.addEventListener('change',()=>picker().classList.remove('is-invalid'));
 const done=ok=>{if(ok&&zoneId==='detailDrop')bootstrap.Modal.getInstance($('uploadDocsModal'))?.hide();};
 zone.addEventListener('drop',async e=>{if(zone.getAttribute('aria-disabled')!=='true'&&!needsCategory())done(await uploadMany([...e.dataTransfer.files],kind,category()));});
 input.onchange=async e=>{const files=[...e.target.files];input.value='';done(await uploadMany(files,kind,category()));};
}
let evidenceObjectUrl='';
async function previewEvidence(url){
 const r=await fetch(url,{headers:{Authorization:'Bearer '+token()}});
 if(!r.ok){
  // Old evidence lived only in server memory and is gone after a restart: say so clearly, where the user is looking.
  const msg=document.createElement('div');msg.className='tn-evidence-missing';
  msg.innerHTML='<strong>This screenshot is no longer available.</strong><span>It was taken before evidence was stored permanently, or the file was removed. Re-run the test to capture a new one.</span>';
  if($('runDialog')?.open){$('evidenceDialogBody').replaceChildren(msg);$('evidenceDialog').showModal();return;}
  $('evidencePreview').replaceChildren(msg);bootstrap.Modal.getOrCreateInstance($('evidenceModal')).show();return;
 }
 const blob=await r.blob();const view=$('evidencePreview');view.replaceChildren();
 if(evidenceObjectUrl)URL.revokeObjectURL(evidenceObjectUrl);
 evidenceObjectUrl=URL.createObjectURL(blob);
 const node=document.createElement(blob.type.startsWith('video/')?'video':'img');
 node.src=evidenceObjectUrl;node.style.maxWidth='100%';node.style.maxHeight='75vh';
 if(node.tagName==='VIDEO'){node.controls=true;node.preload='metadata';}
 // Opened from the run popup: show it in a popup stacked on top, so the run popup stays open underneath.
 if($('runDialog')?.open){const d=$('evidenceDialog');$('evidenceDialogBody').replaceChildren(node);d.showModal();return;}
 view.appendChild(node);bootstrap.Modal.getOrCreateInstance($('evidenceModal')).show();
}
document.addEventListener('click',e=>{const d=$('evidenceDialog');if(d?.open&&(e.target.closest('[data-close-evidence]')||e.target===d))d.close();});
// Attachment preview: images, PDF and text open in the popup; other files offer Download.
let docPreviewUrl='';
async function previewDocument(id){
 const d=(state.context?.documents||[]).find(x=>String(x.id)===String(id));if(!d)return;
 const url='/api/projects/'+encodeURIComponent(requireProject())+'/documents/'+encodeURIComponent(id)+'/download';
 $('docPreviewTitle').textContent=d.filename;
 $('docPreviewMeta').textContent=[(DOC_CATEGORIES[String(d.category||'').toUpperCase()]||d.category||''),Math.ceil(d.file_size/1024)+' KB',d.uploaded_by_name?'Uploaded by '+d.uploaded_by_name:''].filter(Boolean).join(' · ');
 $('docPreviewDownload').onclick=()=>download(url).catch(err=>notice(err.message));
 const body=$('docPreviewBody');body.innerHTML='<div class="tn-muted">Loading preview…</div>';
 $('docPreviewDialog').showModal();
 const r=await fetch(url,{headers:{Authorization:'Bearer '+token()}});
 if(!r.ok){body.innerHTML='<div class="tn-evidence-missing"><strong>This document is no longer available.</strong><span>The file may have been removed from storage.</span></div>';return;}
 const blob=await r.blob(),name=d.filename.toLowerCase(),type=blob.type||'';
 if(docPreviewUrl)URL.revokeObjectURL(docPreviewUrl);docPreviewUrl=URL.createObjectURL(blob);
 if(/^image\//.test(type)||/\.(png|jpe?g|webp|gif)$/.test(name)){const img=new Image();img.src=docPreviewUrl;img.alt=d.filename;body.replaceChildren(img);}
 else if(type==='application/pdf'||name.endsWith('.pdf')){const f=document.createElement('iframe');f.className='tn-doc-frame';f.title=d.filename;f.src=URL.createObjectURL(new Blob([blob],{type:'application/pdf'}));body.replaceChildren(f);}
 else if(/^text\//.test(type)||/\.(txt|csv|md|json|log)$/.test(name)){const pre=document.createElement('pre');pre.className='tn-doc-text';pre.textContent=(await blob.text()).slice(0,200000);body.replaceChildren(pre);}
 else body.innerHTML='<div class="tn-evidence-missing"><strong>Preview is not available for this file type.</strong><span>Word, Excel, PowerPoint and ZIP files open on your computer. Use Download.</span></div>';
}
document.addEventListener('click',e=>{const d=$('docPreviewDialog');if(d?.open&&(e.target.closest('[data-close-doc]')||e.target===d))d.close();});
async function download(url){
 const r=await fetch(url,{headers:{Authorization:'Bearer '+token()}});if(!r.ok)throw Error('Evidence or attachment is no longer available ('+r.status+').');
 const blob=await r.blob(),href=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=href;link.target='_blank';link.rel='noopener';link.download='';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),60000);
}
async function runProjectTests(){
 const button=$('projectRunAll');button.disabled=true;
 try{
  const plan=await api('/api/projects/'+encodeURIComponent(requireProject())+'/project-test-plan',{method:'POST',body:'{}'});
  const out=$('retestOutput');out.replaceChildren();
  if(plan.blocked?.length){const warning=document.createElement('div');warning.className='tn-note mb-2';warning.textContent=plan.blocked.length+' session(s) excluded because they have not been reviewed or cannot be restored.';out.appendChild(warning);}
  if(!plan.groups.length){notice('No project test sessions are ready. Generate and review test cases in Test Studio first.','warning');return;}
  const count=plan.groups.reduce((n,g)=>n+g.caseIds.length,0);
  if(!confirm('Execute '+count+' approved test case(s) across '+plan.groups.length+' session(s)?'))return;
  for(const group of plan.groups){
   const p=document.createElement('div');p.className='tn-card p-3 my-2';out.appendChild(p);p.textContent='Starting '+group.caseIds.length+' approved tests in '+group.sessionId;
   const run=await api('/api/test-runs/start',{method:'POST',body:JSON.stringify({sessionId:group.sessionId,approvedIds:group.caseIds})});p.textContent='Run #'+run.runNumber+' started for '+group.caseIds.length+' approved tests';
   let completed=false;
   for(let i=0;i<120;i++){await new Promise(resolve=>setTimeout(resolve,2500));const progress=await api('/api/test-runs/progress/'+encodeURIComponent(group.sessionId));p.textContent='Run #'+run.runNumber+' · '+(progress.progress?.completed||0)+'/'+(progress.progress?.total||group.caseIds.length)+' complete';if(progress.progress?.complete){completed=true;break;}}
   if(!completed){p.textContent+=' · Still running. Check Test Studio before starting another session.';break;}
  }
  await loadWorkspace();
 }finally{button.disabled=!(state.context?.projectRole==='PROJECT_MANAGER'||state.context?.projectRole==='QA');}
}
async function retest(taskIds,includeChildren=false){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/retest-plan',{method:'POST',body:JSON.stringify({taskIds,includeChildren})});
 const box=$('retestOutput');box.replaceChildren();
 if(d.blocked.length){const p=document.createElement('div');p.className='tn-note mb-2';p.textContent=d.blocked.length+' task(s) cannot run yet: '+d.blocked.map(x=>x.reason).join('; ')+'. Open the existing runner to regenerate/review their cases.';box.appendChild(p);}
 if(!d.groups.length){notice('No selected task is linked to a currently approved, Automation Ready test case.','warning');return;}
 for(const group of d.groups){
 const p=document.createElement('div');p.className='tn-card p-3 my-2';p.textContent='Retest '+group.caseIds.join(', ')+' in session '+group.sessionId+' — starting with existing isolated execution.';
 box.appendChild(p);
 const result=await api('/api/test-runs/start',{method:'POST',body:JSON.stringify({sessionId:group.sessionId,approvedIds:group.caseIds})});
 p.textContent='Run #'+result.runNumber+' started: '+group.caseIds.join(', ')+' · Screenshots/video captured by existing runner when configured.';
 let finished=false;
 for(let retry=0;retry<120;retry++){
 await new Promise(resolve=>setTimeout(resolve,2500));
 const prog=await api('/api/test-runs/progress/'+encodeURIComponent(group.sessionId));
 p.textContent='Run #'+result.runNumber+' · '+(prog.progress?.completed||0)+'/'+(prog.progress?.total||group.caseIds.length)+' complete · '+(prog.progress?.status||prog.state);
 if(prog.progress?.complete){finished=true;break;}
 }
 if(!finished){p.textContent+=' · Still running. Open Run Tests to monitor.';break;}
 }
 await loadWorkspace();
}
let lastTaskTrigger=null;
function bind(){
 if($('inventoryRefresh'))$('inventoryRefresh').onclick=()=>loadInventory().catch(e=>notice(e.message));
 if($('teamCreateForm'))$('teamCreateForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/teams',{method:'POST',body:JSON.stringify(formPayload(e.target))});e.target.reset();await loadTeams();notice('Team created.','success');}catch(err){notice(err.message);}};
 if($('projectTeamMembers'))$('projectTeamMembers').onclick=async e=>{const button=e.target.closest('[data-remove-team-member]');if(!button)return;if(!await confirmDanger({title:'Remove team member?',message:'Do you want to remove '+(nameFrom(button,'Remove member ')||'this member')+' from this team?',note:'They stay on the project; only their team membership is removed.',confirmLabel:'Remove'}))return;try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/teams/'+encodeURIComponent(button.dataset.removeTeamMember)+'/members/'+encodeURIComponent(button.dataset.memberId),{method:'DELETE'});await loadTeams();notice('Team member removed.','success');}catch(err){notice(err.message);}};
 if($('teamMemberForm'))$('teamMemberForm').onsubmit=async e=>{e.preventDefault();try{const data=formPayload(e.target);await api('/api/teams/'+encodeURIComponent(data.teamId)+'/members',{method:'POST',body:JSON.stringify({userId:data.userId,projectId:requireProject()})});e.target.reset();await loadTeams();notice('Team member added.','success');}catch(err){notice(err.message);}};
 if($('teamAttachForm'))$('teamAttachForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/teams',{method:'POST',body:JSON.stringify(formPayload(e.target))});await loadTeams();notice('Team attached.','success');}catch(err){notice(err.message);}};
 if($('projectTeams'))$('projectTeams').onclick=async e=>{const btn=e.target.closest('[data-detach-team]');if(!btn)return;if(!await confirmDanger({title:'Detach team?',message:'Do you want to detach '+(nameFrom(btn,'Detach team ')||'this team')+' from this project?',note:'The team itself is not deleted and can be attached again.',confirmLabel:'Detach'}))return;try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/teams/'+encodeURIComponent(btn.dataset.detachTeam),{method:'DELETE'});await loadTeams();}catch(err){notice(err.message);}};

 $('testLinkForm').onsubmit=async e=>{e.preventDefault();try{const id=state.taskId;if(!id)throw Error('Open a task first.');await api('/api/work-items/'+encodeURIComponent(id)+'/test-links',{method:'POST',body:JSON.stringify(formPayload(e.target))});await loadTaskLinks(id);notice('Test case linked to task.','success');}catch(err){notice(err.message);}};
 $('drawerTestLinks').addEventListener('click',async e=>{const b=e.target.closest('[data-unlink-test]');if(!b)return;if(!await confirmDanger({title:'Unlink test case?',message:'Do you want to unlink '+(nameFrom(b,'Unlink case ')||'this test case')+' from this task?',note:'The test case is not deleted and can be linked again.',confirmLabel:'Unlink'}))return;try{const id=state.taskId;await api('/api/work-items/'+encodeURIComponent(id)+'/test-links/'+encodeURIComponent(b.dataset.unlinkTest),{method:'DELETE'});await loadTaskLinks(id);notice('Test case unlinked.','success');}catch(err){notice(err.message);}});

 document.addEventListener('keydown',e=>{if(!$('taskDrawer').classList.contains('open'))return;if(e.key==='Escape'){e.preventDefault();closeTask();}else if(e.key==='Tab'){const items=[...$('taskDrawer').querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]')].filter(x=>x.getClientRects().length);if(!items.length)return;const first=items[0],last=items[items.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});
 document.querySelectorAll('[data-view]').forEach(el=>el.onclick=()=>show(el.dataset.view));
  $('projectDetailTabs').addEventListener('keydown',e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
   const tabs=[...$('projectDetailTabs').querySelectorAll('[role=tab]')];
   const position=tabs.indexOf(document.activeElement);
   if(position<0)return;
   e.preventDefault();
   const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(position+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
   show(tabs[next].dataset.view);
   tabs[next].focus();
  });
 document.querySelectorAll('[data-go]').forEach(el=>el.onclick=()=>{show(el.dataset.go);if(el.dataset.go==='stories')clearStory();});
 // Projects list: clicking anywhere on a row (except its buttons) opens the project.
 $('projectsBody').addEventListener('click',e=>{if(e.target.closest('a,button,input,select'))return;const row=e.target.closest('tr[data-href]');if(row)window.location.href=row.dataset.href;});
 if($('addScope'))$('addScope').onclick=()=>$('editProfile').click();
 $('projectPicker').onchange=async e=>{closeTask();state.projectId=e.target.value;localStorage.setItem('testnexus:currentProject',state.projectId);try{await loadWorkspace();show(state.projectId?'details':'projects');}catch(err){notice(err.message);}};
 $('environmentForm').onsubmit=async e=>{e.preventDefault();try{const vals=formPayload(e.target);await api('/api/projects/'+encodeURIComponent(requireProject())+'/environments',{method:'POST',body:JSON.stringify({...vals,isDefault:!!e.target.elements.namedItem('isDefault').checked})});e.target.reset();await loadWorkspace();notice('Environment saved.','success');}catch(err){notice(err.message);}};
 // Story type dropdown: tick to change, closes when clicking elsewhere.
 document.addEventListener('change',e=>{
  if(!e.target.closest('#storyTypePick'))return;
  // Ticking "Code Intelligence" ticks (or clears) all of its code checks.
  // Choosing Code Intelligence with nothing ticked ticks all of its checks.
  // Choosing Code Intelligence with nothing ticked ticks all of its checks.
  if(e.target.name==='storyKind'&&e.target.value==='CODE'&&!storyTypeChecks().some(c=>c.checked))for(const c of storyTypeChecks())c.checked=true;
  syncStoryType();
 });
 document.addEventListener('change',e=>{if(e.target.id==='storyEnvironment'&&storyKind()==='SECURITY')renderStorySecurityRole();});
 // Security story: ticking a security test updates the summary line (the tick boxes sit below the type picker).
 document.addEventListener('change',e=>{if(e.target.name!=='storySecurityScenario')return;storySecurityWanted=[...document.querySelectorAll('input[name="storySecurityScenario"]:checked')].map(c=>c.value);syncStoryType();});
 document.addEventListener('change',e=>{if(e.target.id==='storyTargetType')loadStoryTargets();if(e.target.id==='storyRepo'){const i=$('storyCodeBranch');i.dataset.wanted='';i.value='';i.dataset.value='';loadStoryTargets();}});
 document.addEventListener('click',e=>{const d=$('storyTypePick');if(d?.open&&!d.contains(e.target))d.open=false;});
 $('storyForm').onsubmit=async e=>{e.preventDefault();storyFormError('');try{await saveStory();bootstrap.Modal.getOrCreateInstance($('storyModal')).hide();}catch(err){storyFormError(err.message);}};
 document.addEventListener('click',e=>{if(e.target.closest('#storyCreate')){clearStory();openStoryModal();}});
 $('storyLaunch').onclick=async()=>{storyFormError('');try{await launchStory();}catch(err){storyFormError(err.message);}};
 $('workflowForm').onsubmit=async e=>{e.preventDefault();try{
 const f=e.target;await api('/api/projects/'+encodeURIComponent(requireProject())+'/workflow',{method:'PUT',body:JSON.stringify({autoCreateFailedTasks:f.elements.namedItem('autoCreateFailedTasks').checked,autoCloseVerifiedRetests:f.elements.namedItem('autoCloseVerifiedRetests').checked,defaultDeveloper:$('workflowDeveloper').value||null})});
 await loadWorkflow();notice('Project workflow configuration saved.','success');
 }catch(err){notice(err.message);}};
 if($('taskStatusFilter'))$('taskStatusFilter').onchange=async()=>{if($('taskStatusFilter').value==='DELETED'){try{state.deletedTasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/deleted-tasks')).tasks||[];}catch(err){notice(err.message);state.deletedTasks=[];}}renderTasks();};
 $('evidenceModal').addEventListener('hidden.bs.modal',()=>{const v=$('evidencePreview');v.replaceChildren();if(evidenceObjectUrl)URL.revokeObjectURL(evidenceObjectUrl);evidenceObjectUrl='';});
 $('allTasks').onchange=e=>{document.querySelectorAll('.task-select').forEach(x=>x.checked=e.target.checked);updateTaskSelection();};
 $('tasksBody').addEventListener('change',e=>{if(e.target.matches('.task-select'))updateTaskSelection();});
 $('taskSearch').addEventListener('input',renderTasks);
 $('taskSourceFilter')?.addEventListener('change',renderTasks);
 
 $('projectRunAll').onclick=async()=>{try{await runProjectTests();}catch(e){notice(e.message);}};
 $('batchRetest').onclick=async()=>{const ids=[...document.querySelectorAll('.task-select:checked')].map(x=>x.value);if(!ids.length){notice('Select one or more tasks to retest.','warning');return;}try{await retest(ids);}catch(e){notice(e.message);}};
 $('taskStartTest').onclick=()=>launchTaskTest().catch(e=>notice(e.message));
 $('taskShade').onclick=closeTask;$('closeTask').onclick=closeTask;
 $('taskDrawer').addEventListener('click',async e=>{const link=e.target.closest('[data-task]');if(link){try{await openTask(link.dataset.task);}catch(err){notice(err.message);}return;}
 const btn=e.target.closest('[data-task-action]');if(btn){try{await lifecycle(btn.dataset.taskAction);}catch(err){notice(err.message);}return;}
 if(e.target.id==='saveTaskStatus'){try{await changeTaskStatus();}catch(err){notice(err.message);}}
 });
 $('subtaskForm').onsubmit=async e=>{e.preventDefault();try{const id=state.taskId;await api('/api/work-items/'+encodeURIComponent(id)+'/subtasks',{method:'POST',body:JSON.stringify(formPayload(e.target))});e.target.reset();await openTask(id);notice('Subtask created.','success');}catch(err){notice(err.message);}};
 $('commentForm').onsubmit=async e=>{e.preventDefault();try{const id=state.taskId;await api('/api/work-items/'+encodeURIComponent(id)+'/comments',{method:'POST',body:JSON.stringify({comment:$('commentText').value})});e.target.reset();await openTask(id);notice('Comment added.','success');}catch(err){notice(err.message);}};
 $('retestOne').onclick=async()=>{try{await retest([state.taskId]);closeTask();show('tasks');}catch(e){notice(e.message);}};
 $('retestWithChildren').onclick=async()=>{try{await retest([state.taskId],true);closeTask();show('tasks');}catch(e){notice(e.message);}};
 $('memberForm').onsubmit=async e=>{e.preventDefault();try{const v=formPayload(e.target),project=v.projectId||requireProject(),role=v.projectRole||state.accountRoles?.[v.userId]||'QA';await api('/api/projects/'+encodeURIComponent(project)+'/members',{method:'POST',body:JSON.stringify({userId:v.userId,projectRole:role,teamId:v.teamId||null})});if(project===state.projectId)await loadTeams();bootstrap.Modal.getOrCreateInstance($('assignMemberModal')).hide();await loadWorkspace();notice(project===state.projectId?'Member added to the project.':'Member added to '+((state.projects||[]).find(p=>p.id===project)?.name||'the project')+'.','success');}catch(err){notice(err.message);}};
 if($('userForm'))$('userForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/users',{method:'POST',body:JSON.stringify(formPayload(e.target))});e.target.reset();bootstrap.Modal.getOrCreateInstance($('newUserModal')).hide();await fetchDirectory();if(state.view==='users')await loadUsers();notice('User created.','success');}catch(err){notice(err.message);}};
 $('editProfile').onclick=()=>{
 const p=state.context?.project;if(!p)return;const f=$('profileForm');
 for(const [k,v] of Object.entries({name:p.name,referenceNo:p.reference_no,startDate:p.start_date?.slice(0,10),endDate:p.end_date?.slice(0,10),description:p.description,objectives:p.objectives,scopeIn:p.scope_in,scopeOut:p.scope_out,businessRules:p.business_rules,acceptanceCriteria:p.acceptance_criteria,targetUrl:p.target_url,technologyStack:p.technology_stack})){const el=f.elements.namedItem(k);if(el)el.value=v||'';}
 bootstrap.Modal.getOrCreateInstance($('profileModal')).show();
 };
 $('profileForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/profile',{method:'PATCH',body:JSON.stringify(formPayload(e.target))});bootstrap.Modal.getOrCreateInstance($('profileModal')).hide();await loadWorkspace();notice('Project profile saved.','success');}catch(err){notice(err.message);}};

 dropZone('detailDrop','detailFiles','project');dropZone('taskDrop','taskFiles','task');
 document.body.addEventListener('click',async e=>{
 const removeMember=e.target.closest('[data-remove-project-member]');if(removeMember){if(!await confirmDanger({title:'Remove project member?',message:'Do you want to remove '+(nameFrom(removeMember,'Remove project member ')||'this member')+' from the project?',note:'They will lose access to this project. Their past work stays in the history.',confirmLabel:'Remove'}))return;try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/members/'+encodeURIComponent(removeMember.dataset.removeProjectMember),{method:'DELETE'});await loadWorkspace();notice('Member removed.','success');}catch(err){notice(err.message);}return;}
 const editProject=e.target.closest('[data-edit-project]');if(editProject){
  try{await openProject(editProject.dataset.editProject);if($('editProfile').disabled)throw Error('Project manager permission required to edit this project.');$('editProfile').click();}catch(err){notice(err.message);}
  return;
 }
 const editTask=e.target.closest('[data-edit-task]');if(editTask){lastTaskTrigger=editTask;try{await openTask(editTask.dataset.editTask,'edit');}catch(err){notice(err.message);}return;}
 const rt=e.target.closest('[data-retest-seen]');if(rt){
  rt.disabled=true;
  try{await api('/api/work-items/'+encodeURIComponent(rt.dataset.retestSeen)+'/lifecycle',{method:'PATCH',body:JSON.stringify({action:'SEEN'})});
   state.tasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/work-items')).workItems||state.tasks;renderTasks();}
  catch(err){rt.disabled=false;notice(err.message);}
  return;}
 const deleteTask=e.target.closest('[data-delete-task]');if(deleteTask){
  if(!await confirmDanger({title:'Delete task?',message:'Do you want to delete '+(nameFrom(deleteTask,'Delete task ')||'this task')+'?',note:'It moves to deleted items and can be restored. Linked history is kept.',confirmLabel:'Delete task'}))return;
  try{await api('/api/work-items/'+encodeURIComponent(deleteTask.dataset.deleteTask)+'/lifecycle',{method:'PATCH',body:JSON.stringify({action:'DELETE',reason:'Deleted from task table'})});await loadWorkspace();notice('Task moved to deleted items.','success');}catch(err){notice(err.message);}
  return;
 }
 const st=e.target.closest('[data-story]');if(st){selectStory(st.dataset.story);return;}
 const t=e.target.closest('[data-task]');if(t){lastTaskTrigger=t;try{await openTask(t.dataset.task);}catch(err){notice(err.message);}return;}
 const pv=e.target.closest('[data-preview-doc]');if(pv){previewDocument(pv.dataset.previewDoc).catch(err=>notice(err.message));return;}
 const doc=e.target.closest('[data-doc]');if(doc){try{await download('/api/projects/'+encodeURIComponent(requireProject())+'/documents/'+encodeURIComponent(doc.dataset.doc)+'/download');}catch(err){notice(err.message);}return;}
 const file=e.target.closest('[data-task-file]');if(file){try{await download('/api/work-items/'+encodeURIComponent(state.taskId)+'/attachments/'+encodeURIComponent(file.dataset.taskFile)+'/download');}catch(err){notice(err.message);}return;}
 const evidence=e.target.closest('[data-evidence]');if(evidence){try{await previewEvidence(evidence.dataset.evidence);}catch(err){notice(err.message);}return;}
 const restore=e.target.closest('[data-restore]');if(restore){try{await api('/api/work-items/'+encodeURIComponent(restore.dataset.restore)+'/lifecycle',{method:'PATCH',body:JSON.stringify({action:'RESTORE'})});state.deletedTasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/deleted-tasks')).tasks||[];renderTasks();notice('Task restored.','success');}catch(err){notice(err.message);}return;}
 const report=e.target.closest('[data-report]');if(report){openRunDialog(report.dataset.report,report.dataset.runNumber);}
 });
}
function enableSearchableSelects(){
 const setup=select=>{
  if(select.multiple||select.dataset.searchEnhanced==='true'||!['memberUser','newTaskAssignee','workflowDeveloper'].includes(select.id))return;
  select.dataset.searchEnhanced='true';
  const search=document.createElement('input');
  search.type='search';search.className='form-control form-control-sm tn-select-search mb-1';
  search.placeholder='Search options…';
  search.setAttribute('aria-label','Search '+(select.getAttribute('aria-label')||select.name||'options'));
  select.before(search);
  let original=[];let rendering=false;
  const snapshot=()=>{if(!rendering&&!search.value)original=[...select.options].map(o=>({value:o.value,text:o.textContent,disabled:o.disabled}));};
  snapshot();
  const observer=new MutationObserver(()=>snapshot());
  observer.observe(select,{childList:true,subtree:true,characterData:true});
  const restore=()=>{if(!search.value)return;search.value='';render('');};
  const render=q=>{
   const value=select.value;
   rendering=true;observer.disconnect();
   const items=original.filter(o=>!q||o.text.toLocaleLowerCase().includes(q.toLocaleLowerCase()));
   select.replaceChildren(...items.map(o=>new Option(o.text,o.value,false,o.value===value)));
   for(let i=0;i<items.length;i++)select.options[i].disabled=items[i].disabled;
   if(!items.some(o=>o.value===value))select.selectedIndex=-1;
   observer.observe(select,{childList:true,subtree:true,characterData:true});
   rendering=false;
  };
  search.addEventListener('input',()=>render(search.value.trim()));
  search.addEventListener('keydown',e=>{if(e.key==='Escape'){restore();select.focus();}else if(e.key==='ArrowDown'){e.preventDefault();select.focus();}});
  select.addEventListener('change',restore);
  select.addEventListener('focus',()=>{if(!search.value)snapshot();});
 };
 document.querySelectorAll('select:is(#memberUser,#newTaskAssignee,#workflowDeveloper)').forEach(setup);
 new MutationObserver(()=>document.querySelectorAll('select:is(#memberUser,#newTaskAssignee,#workflowDeveloper):not([data-search-enhanced])').forEach(setup)).observe(document.body,{childList:true,subtree:true});
}
async function initialize(){
 bind();enableSearchableSelects();try{
 if(!token()){location.replace('/login.html');return;}
 const me=await api('/api/auth/me');state.user=me.user;try{state.roleTags=(await api('/api/users/role-tags')).tags||{};}catch{state.roleTags={};}window.TestNexusProfileMenu?.mount('currentUser',me.user||{});
 await loadProjects();await fetchDirectory();clearStory();
 await routeFromUrl();
 }catch(e){if(/auth|token|unauthoriz|sign.in/i.test(e.message))location.replace('/login.html');else notice(e.message);}
}
window.addEventListener('popstate',()=>routeFromUrl().catch(e=>notice(e.message)));
// Add member popup: the project role comes from the user's account (DEV -> Developer, QA -> QA, MANAGER or ADMIN -> Project manager).
function accountProjectRole(u){
 if(u.project_role)return u.project_role;
 return {DEV:'DEVELOPER',QA:'QA',MANAGER:'PROJECT_MANAGER',ADMIN:'PROJECT_MANAGER'}[String(u.role||'').toUpperCase()]||'QA';
}
function showMemberRole(){
 const el=$('memberRoleNote');if(!el)return;
 const r=state.accountRoles?.[$('memberUser')?.value];
 if(r&&$('memberRole'))$('memberRole').value=r;
 el.textContent=r?'From the user account: '+(ROLE_LABELS[r]||r):'';
}
document.addEventListener('change',e=>{if(e.target.id==='memberUser'){showMemberRole();pickMemberTeam();}if(e.target.id==='memberRole')pickMemberTeam();if(e.target.id==='memberProject')fillMemberTeams(e.target.value);});
// Add member popup: teams of the chosen project, from the DB.
async function fillMemberTeams(projectId){
 const sel=$('memberTeam');if(!sel)return;
 let teams=state.projectTeams||[];
 if(projectId&&projectId!==state.projectId){try{teams=(await api('/api/projects/'+encodeURIComponent(projectId)+'/project-teams')).teams||[];}catch{teams=[];}}
 sel.innerHTML=teams.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('')||'<option value="">No teams in this project</option>';
 pickMemberTeam();
}
// Pre-select the team that matches the chosen user's role (can be changed).
const ROLE_TEAM={QA:'QA team',DEVELOPER:'Development team',PROJECT_MANAGER:'Project management',VIEWER:'Observers'};
function pickMemberTeam(){
 const sel=$('memberTeam');if(!sel)return;
 const want=(ROLE_TEAM[$('memberRole')?.value||state.accountRoles?.[$('memberUser')?.value]]||'').toLowerCase();
 const opt=[...sel.options].find(o=>o.text.toLowerCase()===want);if(opt)sel.value=opt.value;
}
// ---- Security tests tab (requirement sections 3 / 4): same structure as Code scans ----
// The tab lists the runs (+ New security test, Scenario library); a run opens its own page (results with proof).
const SEC_SAFETY={PASSIVE:['Passive','success'],ACTIVE_READ_ONLY:['Active · read-only','warn'],ACTIVE_CHANGES_DATA:['Active · changes data','danger'],DESTRUCTIVE:['Destructive','danger']};
const SEC_VERDICT={VULNERABLE:['Vulnerable','danger'],SECURE:['Secure','success'],INCONCLUSIVE:['Inconclusive',''],ERROR:['Error',''],FOUND:['Found','danger'],NOT_SEEN:['Not seen','success']};
const SEC_STATUS={COMPLETED:['Completed','success'],RUNNING:['Running','warn'],BLOCKED:['Blocked','danger'],FAILED:['Failed','danger']};
// Library safety: one small chip. Read-only = grey, changes data / many requests = amber (needs the environment switch), passive = green.
const secSafetyChip=x=>{const c=SEC_CHANGING[x.base_check||x.id],k=x.safety==='PASSIVE'?['Passive','ok']:c==='many requests'?['Many requests','warn']:x.safety==='ACTIVE_CHANGES_DATA'||c?['Changes data','warn']:x.safety==='DESTRUCTIVE'?['Destructive','bad']:['Read-only','plain'];return '<span class="tn-chip-sm '+k[1]+'"'+(k[1]==='warn'?' title="Runs only when the environment allows tests that change or delete data"':'')+'>'+esc(k[0])+'</span>';};
const secTag=(map,k)=>{const [t,c]=map[k]||[k,''];return '<span class="tn-tag'+(c?' '+c:'')+'">'+esc(t)+'</span>';};
// What each check needs (custom scenarios use the check they are based on).
const SEC_NEED={'AUTH-001':['Pages that need a login (one per line)','/feedback\n/account\n/api/orders','TestNexus opens each one without any login. Read-only: nothing is changed.'],
 'AUTH-002':['API addresses that need a login (one per line)','/api/orders\n/api/profile','TestNexus calls each one once with a made-up token that belongs to nobody. Read-only: nothing is changed.'],
 'TLS-001':[null,'','TestNexus opens the http:// version of the environment address once and checks it redirects to https://. Only for https:// environments.']};
let secScenarios=[];
// The story form shares this list: a rule or scenario added / changed / deleted here shows in the story picker at once.
async function loadSecScenarios(){secScenarios=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/scenarios')).scenarios||[];$('secScenarioCount').textContent=secScenarios.length;storySecurityList=secScenarios;return secScenarios;}
// Findings: every address a security test case proved vulnerable, with its status from the latest run.
const SEC_FINDING_STATUS={OPEN:['Open','danger'],REOPENED:['Reopened','danger'],FIXED:['Fixed','success']};
let secFindings=[];
// Passive warnings (seen while normal website tests ran) in the findings list: their text, CWE and fix come from the
// same SENSITIVE_TEXT as the run page; OWASP: password / login data → A07, keys in the browser → A01, no HTTPS → A02, rest A05.
const PASSIVE_OWASP={PASSWORD_HEADER:'A07',BASIC_AUTH:'A07',KEY_HEADER:'A01',URL_PARAM:'A01',NO_HTTPS:'A02'};
// The run page's text carries "CWE-693 · A05"; here the OWASP name is added separately, so the short "· A05" is dropped.
const passiveText=x=>{const t=[...(SENSITIVE_TEXT[x.kind]||(()=>[x.kind,'','']))(x)];t[1]=String(t[1]||'').replace(/\s*·\s*A\d\d\b.*$/,'');return t;};
const passiveOwasp=x=>{const id=PASSIVE_OWASP[x.kind]||'A05',o=OWASP_TOP10.find(v=>v[0]===id);return o?id+' '+o[1]:id;};

async function loadSecurityTab(){
 const p=encodeURIComponent(requireProject());
 const [f]=await Promise.all([api('/api/projects/'+p+'/security/findings'),loadSecScenarios()]);
 secFindings=f.findings||[];
 $('secCustomAdd').hidden=!canRerun();
 $('secFindingCount').textContent=secFindings.filter(x=>x.status!=='FIXED'&&x.decision!=='REJECTED').length;
 const canDecide=canRerun();
 $('secFindingRows').innerHTML=secFindings.map((x,i)=>{const pt=x.source==='PASSIVE'?passiveText(x):null;return '<tr class="'+[x.status==='FIXED'?'tn-finding-fixed':'',x.decision==='REJECTED'?'tn-finding-rejected':''].filter(Boolean).join(' ')+'"><td>'+urlCell(x.target)+'<div class="tn-muted small">'+esc(pt?pt[0]:(x.scenario?.id||'')+' · '+(x.message||''))+'</div></td>'
  +'<td><span class="tn-sev tn-sev-'+esc(String(x.severity||'HIGH').toLowerCase())+'">'+esc(titleCaseWord(x.severity||'HIGH'))+'</span><div class="tn-muted small">'+esc(pt?pt[1]:String(x.cwe||'').split(':')[0])+' · '+esc(pt?passiveOwasp(x):owaspText(x.owasp))+'</div></td>'
  +'<td data-sort="'+esc(x.status)+'">'+secTag(SEC_FINDING_STATUS,x.status)+'<div class="tn-muted small mt-1" style="white-space:nowrap">'+Number(x.timesVulnerable)+'/'+Number(x.timesChecked)+' runs</div></td><td><div>'+esc(x.environment||'—')+'</div><div class="small">'+(pt&&!REQUEST_KINDS.has(x.kind)?'<span class="tn-muted">Whole website</span>':'<span class="tn-case-id">'+esc(x.caseId)+'</span>')+'</div></td>'
  
  +'<td data-sort="'+esc(x.lastCheckedAt||'')+'" class="small"><div><span class="tn-muted">First:</span> '+esc(dateTime(x.firstFoundAt))+'</div><div><span class="tn-muted">Last:</span> '+esc(dateTime(x.lastCheckedAt))+'</div></td>'
  +'<td class="tn-finding-actions"><span class="tn-icon-actions">'+actionIcon('eye','data-sec-finding="'+i+'"','Details of this finding')+actionIcon('report','data-sec-finding-run="'+esc(x.lastRunId)+'"','Open the latest run (Run #'+x.lastRunNumber+')')+(canDecide&&x.decision!=='ACCEPTED'?actionIcon('accept','data-sec-accept="'+i+'"','Accept: '+x.target):'')+(canDecide&&x.decision!=='REJECTED'?actionIcon('reject','data-sec-reject="'+i+'"','Reject: '+x.target):'')+'</span>'
  +(x.decision?'<div class="tn-decision-tag">'+decisionTag(x.decision,decisionTitle({decided_by_name:x.decidedByName,decided_at:x.decidedAt}))+'</div>':'')+(x.decision==='REJECTED'&&x.decisionReason?'<div class="tn-muted small tn-reject-reason">'+esc(x.decisionReason)+'</div>':'')+'</td></tr>';}).join('')
  ||'<tr><td colspan="6" class="tn-empty">No security findings. The passive checks look at headers, cookies and passwords / keys sent while the normal website tests run.</td></tr>';
}
// Accept / Reject on a security finding: same icons, tags and reject popup (reason required) as Code scans.
function secDecisionSection(x){return '<div class="tn-case-section"><h3>Decision</h3><p>'+(x.decision?decisionTag(x.decision)+' <span class="tn-muted small">'+esc([x.decidedByName,dateTime(x.decidedAt)].filter(Boolean).join(' · '))+'</span>':'<span class="tn-muted">Not decided</span>')+'</p>'+(x.decision==='REJECTED'&&x.decisionReason?'<p class="small">Reason: '+esc(x.decisionReason)+'</p>':'')+'</div>';}
async function sendSecDecision(key,decision,reason){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/findings/decision',{method:'PUT',body:JSON.stringify({key,decision,reason})});
 await loadSecurityTab();
 // Same as Code scans: say which task was made, was already open, or was cancelled.
 if(decision==='ACCEPTED'&&d.task)notice('Accepted. '+(d.existing?'It already has task '+taskNo(d.task.task_number):'Task '+taskNo(d.task.task_number)+(d.task.assigned_to_name?' and assigned to '+d.task.assigned_to_name:''))+'.','success');
 else if(decision==='REJECTED')notice('Rejected.'+(d.task?' Task '+taskNo(d.task.task_number)+' is cancelled.':''),'success');
 try{state.tasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/work-items')).workItems||state.tasks;renderTasks();}catch{}
}
document.addEventListener('click',async e=>{
 const acc=e.target.closest('[data-sec-accept]');
 if(acc&&!acc.disabled){const x=secFindings[acc.dataset.secAccept];if(!x)return;acc.disabled=true;try{await sendSecDecision(x.key,'ACCEPTED');}catch(err){notice(err.message);acc.disabled=false;}return;}
 const rej=e.target.closest('[data-sec-reject]');
 if(rej){const x=secFindings[rej.dataset.secReject];if(!x)return;
  $('rejectDialogProblem').textContent=x.target+' · '+(x.source==='PASSIVE'?passiveText(x)[0]:(x.scenario?.id||'')+' '+(x.message||''));
  $('rejectReason').value='';delete $('rejectDialog').dataset.ids;$('rejectDialog').dataset.secKey=x.key;$('rejectDialog').showModal();$('rejectReason').focus();}
},true);
function openSecFinding(i){
 const x=secFindings[i];if(!x)return;
 if(x.source==='PASSIVE'){
  const [title,cwe,fix]=passiveText(x),site=!REQUEST_KINDS.has(x.kind);
  $('secResultTitle').textContent=x.target;
  $('secResultMeta').innerHTML=esc(['Passive check',x.environment,site?'Whole website':'Test case '+x.caseId].filter(Boolean).join(' · '))+' '+secTag(SEC_FINDING_STATUS,x.status);
  $('secResultBody').innerHTML='<div class="tn-case-section"><h3>What was seen</h3><p>'+esc(title)+'</p><p class="tn-muted small">'+esc(site?'Seen in the responses of the website while the normal tests ran.':'Sent by the website during test case '+x.caseId+' ('+(x.method||'')+' '+x.target+'). Only the name is recorded, never the value.')+'</p><p class="small">'+esc(cwe)+' · '+esc(passiveOwasp(x))+'</p></div>'
   +'<div class="tn-case-section tn-case-criteria"><h3>How to fix</h3><p>'+esc(fix)+'</p></div>'
   +'<div class="tn-case-section"><h3 title="Fixed = a later run with the checks on no longer saw it'+(site?' on this website.':' in this test case.')+' Runs where the checks were skipped or paused do not count.">Retest history</h3><ul class="tn-sensitive-list">'+(x.history||[]).slice().reverse().map(hh=>'<li>'+secTag(SEC_VERDICT,hh.verdict)+' <strong>Run #'+esc(hh.runNumber)+'</strong> <span class="tn-muted small">'+esc(dateTime(hh.at))+(hh.by?' · '+esc(hh.by):'')+'</span></li>').join('')+'</ul></div>';
  $('secResultBody').innerHTML+=secDecisionSection(x);
  $('secResultDialog').showModal();return;
 }
 const e=x.evidence||{},ev=[e.status!=null?'HTTP '+e.status:'',e.redirectTo?'→ '+e.redirectTo:'',e.title?'"'+e.title+'"':'',e.size?e.size+' bytes':'',e.loginForm===true?'login form shown':e.loginForm===false?'no login form':''].filter(Boolean).join(' · ');
 const sc=secScenarios.find(v=>v.id===x.scenario?.id)||{};
 $('secResultTitle').textContent=x.target;
 $('secResultMeta').innerHTML=esc([(x.scenario?.id||'')+' '+(sc.title||''),x.environment,'Test case '+x.caseId].filter(Boolean).join(' · '))+' '+secTag(SEC_FINDING_STATUS,x.status);
 $('secResultBody').innerHTML='<div class="tn-case-section"><h3>What was proven</h3><p>'+esc(x.message||'')+'</p><p class="tn-muted small">Proof: '+esc(ev)+'</p><p class="small">'+esc(String(x.cwe||''))+' · '+esc(owaspText(x.owasp))+'</p></div>'
  +'<div class="tn-case-section tn-case-criteria"><h3>How to fix</h3><p>'+esc(sc.remediation||'')+'</p></div>'
  +'<div class="tn-case-section"><h3 title="Fixed = the latest run found the address secure. Re-run the test case (Runs & reports ▶) after a fix to retest it.">Retest history</h3><ul class="tn-sensitive-list">'+(x.history||[]).slice().reverse().map(hh=>'<li>'+secTag(SEC_VERDICT,hh.verdict)+' <strong>Run #'+esc(hh.runNumber)+'</strong> <span class="tn-muted small">'+esc(dateTime(hh.at))+(hh.by?' · '+esc(hh.by):'')+'</span></li>').join('')+'</ul></div>';
 $('secResultBody').innerHTML+=secDecisionSection(x);
 $('secResultDialog').showModal();
}
// ---- Accessibility tab (WCAG 2.2, axe-core): same table, icons, popups and decisions as the Security findings ----
// "Please check" = the tool found the spot but a person must decide (Accept = it is a problem, Reject = it is fine).
const A11Y_OWNER={UI:'Front-end (UI) developer',DESIGN:'Design, then front-end',CONTENT:'Content (text, images, videos)'};
let a11yFindings=[];
const a11yWhat=x=>x.help||x.rule;
// Problems | Pages switch (same look as AI learning "Local | Global"): it sits in the table's search bar.
let a11yView='problems',a11yPages=[],a11yPageOnly=null;
function placeA11yToggle(){
 const toggle=$('a11yViewToggle'),key=a11yView==='pages'?'a11yPageRows':a11yView==='checklist'?'a11yChecklistRows':'a11yFindingRows';
 const bar=document.querySelector('.tn-table-filters[data-table-key="'+key+'"]'),row=bar?.querySelector('.tn-table-filters-main')||bar;
 if(toggle&&row&&toggle.parentElement!==row)row.append(toggle);
 toggle?.querySelectorAll('[data-a11y-view]').forEach(b=>b.setAttribute('aria-checked',String(b.dataset.a11yView===a11yView)));
}
function showA11yView(view){
 a11yView=view;$('a11yProblemsWrap').hidden=view!=='problems';$('a11yPagesWrap').hidden=view!=='pages';$('a11yChecklistWrap').hidden=view!=='checklist';placeA11yToggle();
 if(view==='checklist')loadA11yChecklist().catch(err=>notice(err.message));
}
// WCAG checklist: all 55 criteria of WCAG 2.2 A and AA, how each is checked (website scan, code scan, a person) and its
// result. A person can set Pass / Fail / Not applicable on any criterion (project QA or manager).
let a11yChecklist=null,a11yCheckOpen=null;
const A11Y_HOW={WEBSITE:'Website scan',CODE:'Code scan',PERSON:'Person'};
function a11yCheckResult(r){
 const n=(v,w)=>v+' '+w+(v===1?'':'s');
 if(r.result==='PASS')return '<span class="tn-tag success">Pass</span><div class="tn-muted small">by a person</div>';
 if(r.result==='FAIL')return '<span class="tn-tag danger">Fail</span><div class="tn-muted small">by a person</div>';
 if(r.result==='NA')return '<span class="tn-tag">Not applicable</span>';
 if(r.result==='PROBLEMS')return '<span class="tn-tag danger">'+esc(n(r.websiteProblems+r.codeProblems,'problem'))+'</span><div class="tn-muted small">'+esc([r.websiteProblems?'website '+r.websiteProblems:'',r.codeProblems?'code '+r.codeProblems:''].filter(Boolean).join(' · '))+'</div>';
 if(r.result==='TO_CHECK')return '<span class="tn-tag warn">'+esc(r.toCheck)+' to check</span><div class="tn-muted small">Please check in Problems</div>';
 if(r.result==='PASSED_AUTO')return '<span class="tn-tag success">Passed automatic checks</span>';
 return r.automatic?'<span class="tn-tag">Not checked yet</span><div class="tn-muted small">'+(r.scanOnly||!r.how.includes('CODE')?'Start a scan':'Start a scan or a code scan')+'</div>':'<span class="tn-tag warn">To check by a person</span>';
}
function a11yChecklistSummaryText(c){
 const s=c.summary;
 return '<strong>WCAG 2.2 level A and AA: '+s.total+' criteria.</strong> <span>'+s.automatic+' are checked by TestNexus automatically (website scan or code scan), '+s.personOnly+' only by a person.</span>'
  +'<span class="w-100">'+s.passed+' passed · '+s.failed+' failed or with problems · '+s.toCheck+' to check · '+s.notApplicable+' not applicable · '+s.notChecked+' not checked yet.'
  +(s.notChecked||s.toCheck?'':' Every criterion has a result.')+'</span>';
}
function renderA11yChecklist(){
 const c=a11yChecklist;if(!c)return;
 $('a11yChecklistSummary').innerHTML=a11yChecklistSummaryText(c);
 const canEdit=canRerun();
 $('a11yChecklistRows').innerHTML=c.rows.map(r=>'<tr><td><strong>'+esc(r.id)+' '+esc(r.name)+'</strong><div class="tn-muted small">'+esc(r.check)+'</div></td>'
  +'<td>'+esc(r.level)+'</td>'
  +'<td class="small">'+r.how.filter(h=>h!=='PERSON').map(h=>esc(A11Y_HOW[h])).join(', ')+(r.automatic?'<div class="tn-muted">A person can confirm</div>':'Person')+'</td>'
  +'<td data-sort="'+esc(r.result)+'">'+a11yCheckResult(r)+'</td>'
  +'<td class="small">'+(r.person?esc(r.person.by||'—')+'<div class="tn-muted">'+esc(dateTime(r.person.at))+'</div>'+(r.person.note?'<div>'+esc(r.person.note)+'</div>':''):'<span class="tn-muted">—</span>')+'</td>'
  +'<td class="tn-finding-actions"><span class="tn-icon-actions">'+(canEdit?actionIcon('edit','data-a11y-check="'+esc(r.id)+'"','Check '+r.id+' '+r.name):'')+'</span></td></tr>').join('');
}
async function loadA11yChecklist(){
 a11yChecklist=await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/checklist');renderA11yChecklist();setTimeout(placeA11yToggle,0);
}
function openA11yCheck(id){
 const r=a11yChecklist?.rows.find(x=>x.id===id);if(!r)return;a11yCheckOpen=r;
 $('a11yCheckTitle').textContent=r.id+' '+r.name+' (Level '+r.level+')';$('a11yCheckWhat').textContent=r.check;
 $('a11yCheckAuto').textContent=r.automatic?'TestNexus checks this automatically ('+r.how.filter(h=>h!=='PERSON').map(h=>A11Y_HOW[h]).join(', ')+'). Your result is shown instead of the automatic one.':'No tool can check this: test it on the website yourself.';
 document.querySelectorAll('input[name="a11yCheckResult"]').forEach(i=>{i.checked=i.value===(r.person?.result||'');});
 $('a11yCheckNote').value=r.person?.note||'';$('a11yCheckError').hidden=true;$('a11yCheckDialog').showModal();
}
async function saveA11yCheck(){
 const r=a11yCheckOpen;if(!r)return;
 const result=document.querySelector('input[name="a11yCheckResult"]:checked')?.value??'',note=$('a11yCheckNote').value.trim();
 if(result==='FAIL'&&!note){$('a11yCheckError').textContent='Write what is wrong, so the team can fix it.';$('a11yCheckError').hidden=false;$('a11yCheckNote').focus();return;}
 try{
  await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/checklist/'+encodeURIComponent(r.id),{method:'PUT',body:JSON.stringify({result,note})});
  $('a11yCheckDialog').close();await loadA11yChecklist();notice(result?r.id+' saved.':r.id+': person result removed.','success');
 }catch(err){$('a11yCheckError').textContent=err.message;$('a11yCheckError').hidden=false;}
}
// Pages view: same green/red bar as the Runs table, same Created / Last updated cells (the cards are at the top of the tab).
function renderA11yPages(){
 const list=a11yPages,clean=list.filter(p=>!p.failed).length,avg=list.length?Math.round(list.reduce((n,p)=>n+p.score,0)/list.length):0;
 $('a11yPageRows').innerHTML=list.map((p,i)=>{const total=p.passes+p.failed;return '<tr><td><div><code>'+esc(p.page)+'</code></div><div class="tn-muted small">'+esc([p.title,p.environment].filter(Boolean).join(' · '))+'</div></td>'
  +'<td data-sort="'+p.score+'"><div class="tn-run-result"><span class="tn-result '+(p.failed?'fail':'pass')+'">'+p.score+'%</span><span class="tn-run-bar" role="img" aria-label="'+p.passes+' rules passed, '+p.failed+' failed"><span style="width:'+p.score+'%"></span></span><span class="tn-run-counts">'+p.passes+' / '+total+'</span></div></td>'
  +'<td data-sort="'+p.failed+'">'+(p.failed?'<strong>'+p.failed+' problem'+(p.failed===1?'':'s')+'</strong><div class="tn-muted small">'+esc(p.problems.slice(0,3).map(x=>x.help||x.rule).join(' · '))+(p.problems.length>3?' …':'')+'</div>':'<span class="tn-result pass">Clean</span>')+(p.review?'<div class="tn-muted small">'+p.review+' to check by a person</div>':'')+'</td>'
  +'<td data-sort="'+Number(p.checks)+'">'+Number(p.checks)+'</td>'
  +createdCell(p.firstBy,p.firstAt)+updatedCell(p.lastBy,p.lastAt,p.firstBy,p.firstAt)
  +'<td class="tn-finding-actions"><span class="tn-icon-actions">'+actionIcon('eye','data-a11y-page="'+i+'"','Show the problems of '+p.page)+'</span></td></tr>';}).join('')
  ||'<tr><td colspan="7" class="tn-empty">No page checked yet. Start a scan (+ New scan).</td></tr>';
}
async function loadA11yTab(){
 await loadA11yHead().catch(err=>notice(err.message));
 const pid=encodeURIComponent(requireProject());
 const [fd,pd]=await Promise.all([api('/api/projects/'+pid+'/accessibility/findings'),api('/api/projects/'+pid+'/accessibility/pages').catch(()=>({pages:[]}))]);
 a11yPages=pd.pages||[];a11yAllFindings=fd.findings||[];renderA11yPages();renderA11yKpis();
 a11yFindings=(fd.findings||[]).filter(x=>!a11yPageOnly||(a11yPageOnly.pages.includes(x.page)&&x.environment===a11yPageOnly.environment));
 $('a11yPageFilter').hidden=!a11yPageOnly;
 $('a11yPageFilter').innerHTML=a11yPageOnly?'Showing the problems '+(a11yPageOnly.scan?'on the '+a11yPageOnly.pages.length+' page'+(a11yPageOnly.pages.length===1?'':'s')+' checked by <strong>'+esc(a11yPageOnly.scan)+'</strong>':'of <code>'+esc(a11yPageOnly.pages[0])+'</code>')+(a11yPageOnly.environment?' · '+esc(a11yPageOnly.environment):'')+' <button type="button" class="btn btn-outline-primary tn-btn ms-auto" id="a11yPageFilterClear">Show all pages</button>':'';
 setTimeout(placeA11yToggle,0);
 $('a11yFindingCount').textContent=a11yFindings.filter(x=>x.status!=='FIXED'&&x.decision!=='REJECTED').length;
 const canDecide=canRerun();
 $('a11yFindingRows').innerHTML=a11yFindings.map((x,i)=>{const review=x.type==='REVIEW';return '<tr class="'+[x.status==='FIXED'?'tn-finding-fixed':'',x.decision==='REJECTED'?'tn-finding-rejected':''].filter(Boolean).join(' ')+'"><td><strong>'+esc(a11yWhat(x))+'</strong>'+(review?' <span class="tn-tag warn" title="The tool found the spot; a person decides">Please check</span>':'')+'<div class="tn-muted small">'+esc(x.rule)+' · '+Number(x.count)+' element(s)</div></td>'
  +'<td><span class="tn-sev tn-sev-'+esc(String(x.severity).toLowerCase())+'">'+esc(titleCaseWord(x.severity))+'</span><div class="tn-muted small">WCAG '+esc((x.wcag||[]).join(', ')||'—')+' · '+esc(x.level)+'</div></td>'
  +'<td data-sort="'+esc(x.status)+'">'+secTag(SEC_FINDING_STATUS,x.status)+'<div class="tn-muted small mt-1" style="white-space:nowrap">'+Number(x.timesFound)+'/'+Number(x.timesChecked)+' checks</div></td>'
  +'<td><div><code>'+esc(x.page)+'</code></div><div class="tn-muted small">'+esc(x.environment||'—')+(x.caseId?' · <span class="tn-case-id">'+esc(x.caseId)+'</span>':'')+'</div></td>'
  +'<td data-sort="'+esc(x.lastCheckedAt||'')+'" class="small"><div><span class="tn-muted">First:</span> '+esc(dateTime(x.firstFoundAt))+'</div><div><span class="tn-muted">Last:</span> '+esc(dateTime(x.lastCheckedAt))+'</div></td>'
  +'<td class="tn-finding-actions"><span class="tn-icon-actions">'+actionIcon('eye','data-a11y-finding="'+i+'"','Details of this finding')+(x.lastIsScan?'':actionIcon('report','data-sec-finding-run="'+esc(x.lastRunId)+'"','Open the latest run (Run #'+x.lastRunNumber+')'))
  +(canDecide&&x.decision!=='ACCEPTED'?actionIcon('accept','data-a11y-accept="'+i+'"',(review?'It is a problem: ':'Accept: ')+a11yWhat(x)):'')+(canDecide&&x.decision!=='REJECTED'?actionIcon('reject','data-a11y-reject="'+i+'"',(review?'It is fine: ':'Reject: ')+a11yWhat(x)):'')+'</span>'
  +(x.decision?'<div class="tn-decision-tag">'+decisionTag(x.decision,decisionTitle({decided_by_name:x.decidedByName,decided_at:x.decidedAt}))+'</div>':'')+(x.decision==='REJECTED'&&x.decisionReason?'<div class="tn-muted small tn-reject-reason">'+esc(x.decisionReason)+'</div>':'')+'</td></tr>';}).join('')
  ||'<tr><td colspan="6" class="tn-empty">No accessibility findings yet. Start a scan (+ New scan), or run the website tests of an environment with accessibility checks on (Environments → edit).</td></tr>';
}
async function sendA11yDecision(key,decision,reason){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/findings/decision',{method:'PUT',body:JSON.stringify({key,decision,reason})});
 await loadA11yTab();
 if(decision==='ACCEPTED'&&d.task)notice('Accepted. '+(d.existing?'Added to task '+taskNo(d.task.task_number)+' of this rule':'Task '+taskNo(d.task.task_number)+(d.task.assigned_to_name?' and assigned to '+d.task.assigned_to_name:''))+'.','success');
 else if(decision==='REJECTED')notice('Rejected.'+(d.task?' Task '+taskNo(d.task.task_number)+' is cancelled.':''),'success');
 try{state.tasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/work-items')).workItems||state.tasks;renderTasks();}catch{}
}
// ---- Accessibility tab head: project switch, settings per environment, scans (one page or the whole website) ----
let a11yScans=[],a11yScanTimer=null,a11yRuleList=[],a11yMaxPages=50;
const A11Y_OWNER_SHORT={UI:'UI developer',DESIGN:'Design',CONTENT:'Content'};
const A11Y_SCAN_STATUS={RUNNING:'<span class="tn-tag warn">Scanning…</span>',DONE:'<span class="tn-tag success">Done</span>',FAILED:'<span class="tn-tag danger">Failed</span>'};
const a11yActiveEnvs=()=>(state.environments||[]).filter(e=>e.is_active);
const a11yEnvOf=id=>a11yActiveEnvs().find(e=>e.id===id)||a11yActiveEnvs().find(e=>e.is_default)||a11yActiveEnvs()[0]||null;
const a11yEnvOptions=sel=>a11yActiveEnvs().map(e=>'<option value="'+esc(e.id)+'"'+(e.id===sel?' selected':'')+'>'+esc(e.name)+'</option>').join('');
const a11yScanLabel=s=>'Scan #'+Number(s.scan_number)+(Number(s.attempt)>1?' · attempt '+Number(s.attempt):'');
// One row per scan: its attempts (Scan again) are counted, like Times scanned of a code scan; the latest attempt is shown.
function a11yScanGroups(){const m=new Map();for(const s of a11yScans){const g=m.get(s.scan_number);if(!g)m.set(s.scan_number,{...s,first:s,times:1});else{g.times++;if(new Date(s.started_at)<new Date(g.first.started_at))g.first=s;}}return [...m.values()];}
function a11yScanWhat(s){const pages=String(s.start_path||'/').split('\n');return s.mode==='WHOLE'?'Whole website from '+pages[0]:pages.length===1?'Page '+pages[0]:pages.length+' chosen pages';}
async function loadA11yHead(){
 const pid=encodeURIComponent(requireProject());
 const [envs,scans]=await Promise.all([api('/api/projects/'+pid+'/environments'),api('/api/projects/'+pid+'/accessibility/scans').catch(()=>({scans:[]}))]);
 state.environments=envs.environments||[];state.envCanManage=!!envs.canManage;state.securityStop=envs.securityStop||null;state.a11yPause=envs.a11yPause||null;
 a11yRuleList=envs.a11yRules||[];a11yScans=scans.scans||[];a11yMaxPages=scans.maxPages||50;
 const pause=state.a11yPause;
 // While accessibility testing is paused (Environments tab), no scan can be started.
 $('a11yScanCreate').hidden=!canRerun()||!!pause;
 $('a11yScanCount').textContent=new Set(a11yScans.map(x=>x.scan_number)).size;
 const s=a11yScans[0];
 $('a11yScanStrip').hidden=!s;
 $('a11yScanStrip').innerHTML=s?'<strong>Last scan: '+esc(a11yScanLabel(s))+'</strong> '+(A11Y_SCAN_STATUS[s.status]||'')+' <span>'+esc(s.environment)+' · '+esc(a11yScanWhat(s))+'</span>'
  +(s.status==='RUNNING'?'<span class="tn-muted">· started '+esc(dateTime(s.started_at))+(s.started_by_name?' by '+esc(s.started_by_name):'')+'. The findings update when it is done.</span>'
   :'<span class="tn-muted">· '+Number(s.pages_checked)+' page(s) checked · '+Number(s.problems)+' problem(s) · '+esc(dateTime(s.completed_at||s.started_at))+(s.started_by_name?' · '+esc(s.started_by_name):'')+'</span>')
  +(s.error?'<span class="tn-muted small w-100">'+esc(s.error)+'</span>':''):'';
 clearTimeout(a11yScanTimer);
 // While a scan runs, the tab checks every 5 seconds and shows the findings when it is done.
 if(s?.status==='RUNNING')a11yScanTimer=setTimeout(()=>{if($('view-a11y').classList.contains('active'))loadA11yTab().catch(()=>{});},5000);
}
// New scan popup.
const A11Y_SCAN_HINT={WHOLE:'Opens the start page and follows the links of the website, checking every page it reaches (up to {n}). Logout and delete links are never opened.',PAGE:'Checks only the pages you write, one address per line (up to {n}).'};
function a11yScanLoginOptions(env){
 const users=(env?.test_users||[]).filter(u=>u.hasPassword&&u.role);
 return '<option value="NONE">Do not log in</option>'+users.map((u,i)=>'<option value="'+esc(u.role)+'"'+(env.login_required&&i===0?' selected':'')+'>'+esc(u.role)+(u.username?' ('+esc(u.username)+')':'')+'</option>').join('');
}
function syncA11yScan(){
 const m=document.querySelector('input[name="a11yScanMode"]:checked')?.value||'WHOLE';
 $('a11yScanModeHint').textContent=A11Y_SCAN_HINT[m].replace('{n}',a11yMaxPages);
 $('a11yScanStartField').hidden=m!=='WHOLE';$('a11yScanPagesField').hidden=m!=='PAGE';
}
function openA11yScan(prefill){
 const byName=prefill?.environment?a11yActiveEnvs().find(e=>String(e.name).toLowerCase()===String(prefill.environment).toLowerCase()):null;
 const env=byName||a11yEnvOf(null);if(!env){notice('Create an environment first (Environments tab).');return;}
 $('a11yScanEnv').innerHTML=a11yEnvOptions(env.id);$('a11yScanLogin').innerHTML=a11yScanLoginOptions(env);
 if(prefill?.pages?.length){document.querySelectorAll('input[name="a11yScanMode"]').forEach(r=>{r.checked=r.value==='PAGE';});$('a11yScanPages').value=prefill.pages.join(String.fromCharCode(10));}
 syncA11yScan();$('a11yScanDialog').showModal();
}
// Tasks → 🔍 on an accessibility task: re-check its pages (the retest), like "Scan again" of a code-scan task.
// Scans → 👁 → Scan history: every attempt of the scan, with New / Fixed compared with the attempt before it
// (like Code scans). 👁 on an attempt shows exactly what that attempt found. Closing goes one step back.
const A11Y_SEV={critical:'CRITICAL',serious:'HIGH',moderate:'MEDIUM',minor:'LOW'};
let a11yHistoryScan=null;
function openA11yScanHistory(n){
 const list=a11yScans.filter(x=>Number(x.scan_number)===Number(n)).sort((a,b)=>Number(a.attempt)-Number(b.attempt));if(!list.length)return;
 a11yHistoryScan=n;const last=list[list.length-1];
 $('a11yScanHistoryTitle').textContent='Scan history · Scan #'+n;
 $('a11yScanHistoryMeta').textContent=[last.environment,a11yScanWhat(last),list.length+' attempt'+(list.length===1?'':'s')].join(' · ');
 $('a11yScanHistoryBody').innerHTML=list.map((x,i)=>{
  const now=new Set(x.problem_keys||[]),before=i?new Set(list[i-1].problem_keys||[]):null,done=x.status==='DONE';
  const added=before&&done?[...now].filter(k=>!before.has(k)).length:null,fixed=before&&done?[...before].filter(k=>!now.has(k)).length:null;
  return '<tr><td><strong>Attempt '+Number(x.attempt)+'</strong>'+(i===list.length-1?' <span class="tn-muted small">(latest)</span>':'')+'</td><td>'+esc(x.started_by_name||'—')+'</td><td>'+Number(x.pages_checked)+'</td><td>'+(A11Y_SCAN_STATUS[x.status]||'')+(x.error?'<div class="tn-muted small">'+esc(x.error)+'</div>':'')+'</td>'
   +'<td>'+(done?now.size:'—')+'</td><td>'+(added==null?'—':added?'<span class="tn-result fail">'+added+'</span>':'0')+'</td><td>'+(fixed==null?'—':fixed?'<span class="tn-result pass">'+fixed+'</span>':'0')+'</td>'
   +createdCell(x.started_by_name,x.started_at)+'<td><span class="tn-icon-actions">'+(done?actionIcon('eye','data-a11y-attempt="'+esc(x.id)+'"','What attempt '+Number(x.attempt)+' found'):'')+'</span></td></tr>';
 }).reverse().join('');
 if($('a11yScansDialog').open)$('a11yScansDialog').close();
 $('a11yScanHistoryDialog').showModal();
}
async function openA11yAttempt(id){
 try{
  const d=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/scans/'+encodeURIComponent(id))).scan;
  $('a11yAttemptTitle').textContent=a11yScanLabel(d)+' · results';
  $('a11yAttemptMeta').textContent=[d.environment,a11yScanWhat(d),(d.started_by_name||''),dateTime(d.completed_at||d.started_at)].filter(Boolean).join(' · ');
  const rows=[];
  for(const p of d.pages||[]){
   const res=(p.results||[]);
   if(!res.length)rows.push('<tr><td><code>'+esc(p.page)+'</code><div class="tn-muted small">'+esc(p.title||'')+'</div></td><td colspan="4"><span class="tn-result pass">Clean</span> <span class="tn-muted small">'+Number(p.passes||0)+' rules passed</span></td></tr>');
   for(const r of res)rows.push('<tr><td><code>'+esc(p.page)+'</code><div class="tn-muted small">'+esc(p.title||'')+'</div></td><td><strong>'+esc(r.help||r.rule)+'</strong>'+(r.status==='REVIEW'?' <span class="tn-tag warn">Please check</span>':'')+'<div class="tn-muted small">'+esc(r.rule)+'</div></td><td><span class="tn-sev tn-sev-'+esc(String(A11Y_SEV[r.impact]||'MEDIUM').toLowerCase())+'">'+esc(titleCaseWord(A11Y_SEV[r.impact]||'MEDIUM'))+'</span></td><td>'+esc((r.wcag||[]).join(', ')||'—')+' · '+esc(r.level||'')+'</td><td>'+Number(r.count||1)+(r.targets?.length?'<div class="tn-muted small"><code>'+esc(r.targets[0])+'</code>'+(r.targets.length>1?' +'+(r.targets.length-1):'')+'</div>':'')+'</td></tr>');
  }
  $('a11yAttemptBody').innerHTML=rows.join('')||'<tr><td colspan="5" class="tn-empty">No page was checked in this attempt.</td></tr>';
  $('a11yAttemptNote').textContent='What this attempt found at that time. The Problems view shows the latest status of each problem.';
  a11yOpeningAttempt=true;$('a11yScanHistoryDialog').close();a11yOpeningAttempt=false;$('a11yAttemptDialog').showModal();
 }catch(err){notice(err.message);}
}
document.addEventListener('click',e=>{
 const t=e.target;
 const h=t.closest('[data-a11y-scan-history]');if(h){openA11yScanHistory(h.dataset.a11yScanHistory);return;}
 const at=t.closest('[data-a11y-attempt]');if(at){openA11yAttempt(at.dataset.a11yAttempt);return;}
 if(t.closest('#a11yScanHistoryClose')){$('a11yScanHistoryDialog').close();return;}
 if(t.closest('#a11yAttemptClose')){$('a11yAttemptDialog').close();}
});
// Closing goes one step back: attempt → history → scans list.
$('a11yAttemptDialog')?.addEventListener('close',()=>{if(a11yHistoryScan!=null)openA11yScanHistory(a11yHistoryScan);});
$('a11yScanHistoryDialog')?.addEventListener('close',()=>{if(!$('a11yAttemptDialog').open&&!a11yOpeningAttempt)openA11yScans();});
let a11yOpeningAttempt=false;
// Scans → 👁: the Problems view shows only the pages that scan checked (with their latest status).
document.addEventListener('click',e=>{
 const v=e.target.closest('[data-a11y-scan-view]');if(!v)return;
 const sc=a11yScans.find(x=>String(x.id)===v.dataset.a11yScanView);if(!sc)return;
 a11yPageOnly={pages:sc.page_list||[],environment:sc.environment,scan:a11yScanLabel(sc)};
 $('a11yScansDialog').close();showA11yView('problems');loadA11yTab().catch(err=>notice(err.message));
});
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-a11y-scan-again]');if(!b||b.disabled)return;
 b.disabled=true;
 try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/scans/'+encodeURIComponent(b.dataset.a11yScanAgain)+'/again',{method:'POST',body:'{}'});
  $('a11yScansDialog').close();notice(a11yScanLabel(d.scan)+' started with the same setup. The findings update when it is done.','success');await loadA11yTab();}
 catch(err){notice(err.message);b.disabled=false;}
});
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-a11y-scan-task]');if(!b)return;
 const t=(state.tasks||[]).find(x=>String(x.id)===b.dataset.a11yScanTask);if(!t)return;
 show('a11y');
 try{await loadA11yHead();openA11yScan({environment:t.metadata?.environment,pages:t.metadata?.pages||[]});}catch(err){notice(err.message);}
});
async function startA11yScan(){
 const btn=$('a11yScanStartBtn'),m=document.querySelector('input[name="a11yScanMode"]:checked')?.value||'WHOLE';
 btn.disabled=true;
 try{
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/scans',{method:'POST',body:JSON.stringify({environmentId:$('a11yScanEnv').value,mode:m,
   paths:m==='WHOLE'?[$('a11yScanStart').value||'/']:$('a11yScanPages').value,loginAs:$('a11yScanLogin').value})});
  $('a11yScanDialog').close();notice('Scan #'+d.scan.scan_number+' started. The findings update when it is done.','success');await loadA11yTab();
 }catch(err){notice(err.message);}finally{btn.disabled=false;}
}
function openA11yScans(){
 const canScan=canRerun()&&!state.a11yPause,busy=a11yScans.some(x=>x.status==='RUNNING');
 $('a11yScanRows').innerHTML=a11yScanGroups().map(s=>'<tr><td><strong>Scan #'+Number(s.scan_number)+'</strong>'+(s.times>1?'<div class="tn-muted small">latest: attempt '+Number(s.attempt)+'</div>':'')+'</td><td>'+esc(s.environment)+'</td><td>'+esc(a11yScanWhat(s))+(s.login_as&&!['NONE','DEFAULT'].includes(s.login_as)?'<div class="tn-muted small">logged in as '+esc(s.login_as)+'</div>':'')+'</td><td>'+(A11Y_SCAN_STATUS[s.status]||'')+(s.error?'<div class="tn-muted small">'+esc(s.error)+'</div>':'')+'</td><td>'+Number(s.pages_checked)+'</td><td>'+Number(s.problems)+'</td><td data-sort="'+s.times+'">'+s.times+'</td>'+createdCell(s.first.started_by_name,s.first.started_at)+updatedCell(s.started_by_name,s.completed_at||s.started_at,s.first.started_by_name,s.first.started_at)
  // Scan again: the same environment, pages and login user (like "Scan again" of a code scan).
  +'<td><span class="tn-icon-actions">'+actionIcon('eye','data-a11y-scan-history="'+Number(s.scan_number)+'"','Scan history of Scan #'+Number(s.scan_number)+' (every attempt)')+(canScan&&s.environment_id?actionIcon('scan','data-a11y-scan-again="'+esc(s.id)+'"'+(busy?' disabled':''),busy?'Wait until the running scan is finished':'Scan again with the same setup (new attempt of Scan #'+Number(s.scan_number)+')'):'')+'</span></td></tr>').join('')
  ||'<tr><td colspan="10" class="tn-empty">No scans yet. Start one with + New scan.</td></tr>';
 $('a11yScansDialog').showModal();
}
document.addEventListener('click',e=>{
 const t=e.target;
 if(t.closest('#a11yScanCreate'))openA11yScan();
 else if(t.closest('#a11yScansOpen'))openA11yScans();
 else if(t.closest('#a11yScansClose'))$('a11yScansDialog').close();
 else if(t.closest('#a11yScanCancel'))$('a11yScanDialog').close();
 else if(t.closest('#a11yScanStartBtn'))startA11yScan();
});
document.addEventListener('change',e=>{
 const t=e.target;
 if(t.name==='a11yScanMode')syncA11yScan();
 else if(t.id==='a11yScanEnv'){const env=a11yEnvOf(t.value);$('a11yScanLogin').innerHTML=a11yScanLoginOptions(env);}
});
document.addEventListener('click',e=>{
 const v=e.target.closest('[data-a11y-view]');if(v){showA11yView(v.dataset.a11yView);return;}
 const ck=e.target.closest('[data-a11y-check]');if(ck){openA11yCheck(ck.dataset.a11yCheck);return;}
 if(e.target.closest('#a11yCheckSave')){saveA11yCheck();return;}
 if(e.target.closest('#a11yCheckCancel')){$('a11yCheckDialog').close();return;}
 const pg=e.target.closest('[data-a11y-page]');if(pg){const p=a11yPages[pg.dataset.a11yPage];if(!p)return;a11yPageOnly={pages:[p.page],environment:p.environment};showA11yView('problems');loadA11yTab().catch(err=>notice(err.message));return;}
 if(e.target.closest('#a11yPageFilterClear')){a11yPageOnly=null;loadA11yTab().catch(err=>notice(err.message));}
});
// ---- Accessibility tab cards (both views) and the Accessibility report (same look and PDF as the Security report) ----
let a11yAllFindings=[];
function a11yStats(){
 const pages=a11yPages,open=a11yAllFindings.filter(x=>x.status!=='FIXED'&&x.decision!=='REJECTED');
 return {pages,open,clean:pages.filter(p=>!p.failed).length,fixed:a11yAllFindings.filter(x=>x.status==='FIXED').length,
  review:open.filter(x=>x.type==='REVIEW').length,score:pages.length?Math.round(pages.reduce((n,p)=>n+p.score,0)/pages.length):0,
  last:pages.reduce((a,p)=>!a||new Date(p.lastAt)>new Date(a.lastAt)?p:a,null)};
}
function renderA11yKpis(){
 const s=a11yStats();
 const kpi=(icon,tone,label,value,extra='')=>'<div class="tn-kpi"><span class="tn-kpi-label"><span class="tn-kpi-icon tn-kpi-'+tone+'" aria-hidden="true">'+icon+'</span>'+label+'</span><b>'+value+'</b>'+extra+'</div>';
 const svg=p=>'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">'+p+'</svg>';
 $('a11yKpis').hidden=!s.pages.length&&!a11yAllFindings.length;
 $('a11yKpis').innerHTML=
  kpi(svg('<path d="M20 6 9 17l-5-5"/>'),s.score>=90?'green':s.score>=70?'amber':'orange','Website score',s.pages.length?s.score+'%':'—',s.pages.length?'<div class="tn-mini-bar" role="img" aria-label="'+s.score+' percent"><span style="width:'+s.score+'%"></span></div>':'')+
  kpi(svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),'violet','Pages checked',s.pages.length,'<div class="tn-kpi-sub">'+s.clean+' clean</div>')+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>'),s.open.length?'orange':'slate','Open problems',s.open.length,s.review?'<div class="tn-kpi-sub">'+s.review+' to check by a person</div>':'')+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),'green','Fixed',s.fixed)+
  kpi(svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),'blue','Last checked',s.last?esc(date(s.last.lastAt)):'—',s.last?'<div class="tn-kpi-sub">'+esc(s.last.lastLabel||'')+'</div>':'');
}
// Accessibility report: 1 Summary · 2 Statistics · 3 Pages · 4 Problems summary · 5 Problem details · 6 Code scans · 7 WCAG checklist.
function a11yOverall(s){return !s.pages.length?['Not tested','none']:s.score>=95&&!s.open.length?['Good','pass']:s.score>=80?['Needs work','med']:['Poor','high'];}
let a11yCodeScans=null;
function a11yReportHtml(){
 const s=a11yStats(),F=a11yAllFindings;
 const badge=(text,cls)=>'<span class="tn-rpt-badge '+cls+'">'+esc(text)+'</span>';
 const sec=(n,title,body,note='')=>'<section class="tn-rpt-sec"><h3><span class="tn-rpt-no">'+n+'</span>'+title+'</h3>'+(note?'<p class="tn-rpt-note">'+note+'</p>':'')+body+'</section>';
 const sub=(title,body)=>'<div class="tn-rpt-sub"><h4>'+title+'</h4>'+body+'</div>';
 const table=(head,rows,empty)=>'<table class="tn-rpt-table"><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.join(''):'<tr><td colspan="'+head.length+'" class="tn-rpt-empty">'+esc(empty)+'</td></tr>')+'</tbody></table>';
 const sevChip=v=>{const k=String(v||'MEDIUM').toLowerCase();return '<span class="tn-sev tn-sev-'+esc(k)+'">'+esc(k.charAt(0).toUpperCase()+k.slice(1))+'</span>';};
 const plural=(n,w)=>n+' '+w+(n===1?'':'s');
 const kpi=(n,l,cls='')=>'<div class="tn-rpt-kpi '+cls+'"><b>'+n+'</b><span>'+esc(l)+'</span></div>';
 const overall=a11yOverall(s),envs=[...new Set(s.pages.map(p=>p.environment).filter(Boolean))];
 const levels=[...new Set(envs.map(n=>(state.environments||[]).find(e=>String(e.name).toLowerCase()===String(n).toLowerCase())?.a11y_level||'AA'))];
 // One short summary: pages (clean / with problems), then open and fixed problems.
 const summary=!s.pages.length?'No page has been checked yet.'
  :plural(s.pages.length,'page')+' checked automatically against WCAG 2.2 level '+esc(levels.join(' / ')||'AA')+': '+s.clean+' clean, '+(s.pages.length-s.clean)+' with problems. '
   +(s.open.length?plural(s.open.length,'open problem')+' to fix'+(s.review?' ('+s.review+' to check by a person)':'')+'.':'No open problems.')+(s.fixed?' '+s.fixed+' fixed.':'')
   +(a11yChecklist?' WCAG 2.2 checklist: '+a11yChecklist.summary.passed+' of '+a11yChecklist.summary.total+' criteria passed, '+a11yChecklist.summary.failed+' failed or with problems, '+a11yChecklist.summary.notChecked+' not checked yet (section 7).':'');
 const s1='<div class="tn-rpt-exec"><div class="tn-rpt-overall"><span>Overall result</span>'+badge(overall[0],overall[1])+'</div><p>'+summary+'</p></div>'
  +'<div class="tn-rpt-kpis">'+kpi(s.pages.length?s.score+'%':'—','Website score',s.score>=90?'ok':s.score>=70?'warn':'bad')+kpi(s.pages.length,'Pages checked')+kpi(s.clean,'Clean pages','ok')+kpi(s.pages.length-s.clean,'Pages with problems','bad')+kpi(s.open.length,'Open problems','bad')+kpi(s.fixed,'Fixed','ok')+'</div>'
  +'<div class="tn-rpt-ai" id="a11yReportAi"><button type="button" class="btn btn-sm btn-outline-primary" data-a11y-report-ai>Write summary with AI</button></div>';
 // 2. Statistics: the same charts as the Security report: green / red stacked bars with a legend and their numbers as a
 // table, checks over time, and one-colour bars for the open problems.
 const bars=(list,max)=>list.length?'<div class="tn-chart-rows">'+list.map(([label,n,title])=>'<div class="tn-chart-row"><span class="tn-chart-label">'+esc(label)+'</span><div class="tn-chart-track"><i class="one" style="width:'+(n*100/Math.max(max,1)).toFixed(1)+'%" title="'+esc(title||label+': '+n)+'"></i></div><span class="tn-chart-val">'+esc(String(n))+'</span></div>').join('')+'</div>':'<p class="tn-rpt-empty">Nothing to show yet.</p>';
 const ST=[['ok','Clean / passed','ok'],['bad','With problems / failed','bad']];
 const legend='<div class="tn-chart-legend">'+ST.map(x=>'<span><i class="'+x[2]+'"></i>'+x[1]+'</span>').join('')+'</div>';
 const stack=(ok,bad,label)=>{const tot=ok+bad;return '<div class="tn-chart-stack" role="img" aria-label="'+esc(label+': '+ok+' clean or passed, '+bad+' with problems')+'">'+[[ok,'ok','Clean / passed'],[bad,'bad','With problems']].filter(x=>x[0]).map(x=>'<i class="'+x[1]+'" style="flex:'+x[0]+'" title="'+esc(label+' · '+x[2]+': '+x[0]+' of '+tot)+'">'+(x[0]/Math.max(tot,1)>=0.12?x[0]:'')+'</i>').join('')+'</div>';};
 const pct=(n,t)=>t?Math.round(n*100/t)+'%':'0%',np=s.pages.length,bp=np-s.clean;
 const allPages=np?stack(s.clean,bp,'All pages')+'<table class="tn-rpt-table tn-rpt-mini"><tbody><tr><td><i class="tn-dot ok"></i>Clean</td><td class="num">'+s.clean+'</td><td class="num tn-muted">'+pct(s.clean,np)+'</td></tr><tr><td><i class="tn-dot bad"></i>With problems</td><td class="num">'+bp+'</td><td class="num tn-muted">'+pct(bp,np)+'</td></tr><tr class="tot"><td>Total</td><td class="num">'+np+'</td><td class="num tn-muted">100%</td></tr></tbody></table>':'<p class="tn-rpt-empty">No results yet.</p>';
 // Checks over time: every finished scan attempt, by day (pages clean / with problems)
 const days=[...(a11yScans||[]).filter(x=>x.status==='DONE').reduce((m,x)=>{const day=String(x.completed_at||x.started_at).slice(0,10),d=m.get(day)||{day,ok:0,bad:0};const badPages=new Set((x.problem_keys||[]).map(k=>k.split('|')[1])).size;d.bad+=badPages;d.ok+=Math.max(0,Number(x.pages_checked)-badPages);return m.set(day,d);},new Map()).values()].sort((a,b)=>a.day.localeCompare(b.day)).slice(-14);
 const maxT=Math.max(1,...days.map(d=>d.ok+d.bad));
 const trend=days.length?'<div class="tn-chart-cols">'+days.map(d=>{const tot=d.ok+d.bad,label=new Date(d.day+'T00:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});return '<div class="tn-chart-col"><span class="tn-chart-val">'+tot+'</span><div class="tn-chart-colbar" style="height:'+(tot*100/maxT).toFixed(1)+'%">'+[['bad','bad','With problems'],['ok','ok','Clean']].filter(x=>d[x[0]]).map(x=>'<i class="'+x[1]+'" style="flex:'+d[x[0]]+'" title="'+esc(label+' · '+x[2]+': '+d[x[0]])+'"></i>').join('')+'</div><span class="tn-chart-x">'+esc(label)+'</span></div>';}).join('')+'</div>'+legend:'<p class="tn-rpt-empty">No scan yet.</p>';
 // Results by page: passed / failed rules of every page, then the same numbers as a table
 const pageChart=np?'<div class="tn-chart-rows">'+s.pages.map(p=>'<div class="tn-chart-row"><span class="tn-chart-label">'+esc(p.page)+'</span>'+stack(p.passes,p.failed,p.page)+'<span class="tn-chart-val">'+p.score+'%</span></div>').join('')+'</div>'+legend:'';
 const pageTable=table(['Page','Rules checked','Passed','Failed','Score','Status'],s.pages.map(p=>'<tr><td><code>'+esc(p.page)+'</code></td><td class="num">'+(p.passes+p.failed)+'</td><td class="num">'+p.passes+'</td><td class="num">'+p.failed+'</td><td class="num">'+p.score+'%</td><td>'+(p.failed?badge('Problems','high'):badge('Clean','pass'))+'</td></tr>'),'No page checked yet.');
 const byOwner=['UI','DESIGN','CONTENT'].map(o=>[A11Y_OWNER[o],s.open.filter(x=>x.owner===o).length]).filter(x=>x[1]);
 const byLevel=['A','AA'].map(l=>['Level '+l,s.open.filter(x=>x.level===l).length]).filter(x=>x[1]);
 const s2='<div class="tn-rpt-grid2">'+sub('All pages',allPages)+sub('Checks over time',trend)+'</div>'+sub('Results by page',pageChart+pageTable)
  +'<div class="tn-rpt-grid2">'+sub('Open problems by WCAG level',bars(byLevel,Math.max(0,...byLevel.map(x=>x[1]))))+sub('Open problems by who usually fixes them',bars(byOwner,Math.max(0,...byOwner.map(x=>x[1]))))+'</div>';
 // 3. Pages
 const s3=table(['Page','Environment','Score','Rules passed','Problems','Last checked'],s.pages.map(p=>'<tr><td><code>'+esc(p.page)+'</code>'+(p.title?'<div class="tn-rpt-note mb-0">'+esc(p.title)+'</div>':'')+'</td><td>'+esc(p.environment||'—')+'</td><td class="num">'+p.score+'%</td><td class="num">'+p.passes+' / '+(p.passes+p.failed)+'</td><td>'+(p.failed?esc(p.problems.map(x=>x.help||x.rule).join(' · ')):badge('Clean','pass'))+'</td><td>'+esc((p.lastLabel||'')+' · '+dateTime(p.lastAt))+'</td></tr>'),'No page checked yet.');
 // 4 + 5. Problems grouped by rule (one rule on 10 pages is one problem with 10 places)
 const groups=[...F.filter(x=>x.decision!=='REJECTED').reduce((m,x)=>{const k=x.environment+'|'+x.rule;const g=m.get(k)||{...x,items:[]};g.items.push(x);m.set(k,g);return m;},new Map()).values()];
 const RANK=['CRITICAL','HIGH','MEDIUM','LOW'];
 groups.forEach(g=>{g.openItems=g.items.filter(x=>x.status!=='FIXED');g.severity=g.items.map(x=>x.severity).sort((a,b)=>RANK.indexOf(a)-RANK.indexOf(b))[0];});
 groups.sort((a,b)=>(b.openItems.length?1:0)-(a.openItems.length?1:0)||RANK.indexOf(a.severity)-RANK.indexOf(b.severity)||a.rule.localeCompare(b.rule));
 const id=i=>'AC-'+String(i+1).padStart(2,'0');
 const gStatus=g=>g.openItems.length?badge(g.openItems.length+' open','high'):badge('Fixed','pass');
 const s4=table(['ID','Problem','WCAG','Severity','Pages','Status','Decision'],groups.map((g,i)=>'<tr><td class="num"><a href="#tn-a'+(i+1)+'" class="tn-rpt-fid">'+id(i)+'</a></td><td>'+esc(g.help||g.rule)+'<div class="tn-rpt-note mb-0">'+esc(g.rule)+(g.type==='REVIEW'?' · to check by a person':'')+'</div></td><td>'+esc((g.wcag||[]).join(', ')||'—')+' · '+esc(g.level)+'</td><td>'+sevChip(g.severity)+'</td><td class="num">'+g.items.length+'</td><td>'+gStatus(g)+'</td><td>'+(g.items.some(x=>x.decision==='ACCEPTED')?'Accepted (task)':'Not decided')+'</td></tr>'),'No accessibility problem found.');
 const s5=groups.map((g,i)=>'<article class="tn-rpt-finding" id="tn-a'+(i+1)+'"><header><span class="tn-rpt-fid">'+id(i)+'</span><h4>'+esc(g.help||g.rule)+'</h4>'+sevChip(g.severity)+'</header><div class="tn-rpt-fbody">'
  +'<p class="tn-rpt-fmeta">'+esc(['WCAG '+((g.wcag||[]).join(', ')||'—'),'Level '+g.level,g.rule,'Usually fixed by: '+(A11Y_OWNER[g.owner]||A11Y_OWNER.UI),plural(g.items.length,'page')].join(' · '))+'</p>'
  +'<ol class="tn-rpt-locs">'+g.items.map(x=>'<li><div class="tn-rpt-loc"><div class="tn-rpt-loc-main"><code>'+esc(x.page)+'</code> '+(x.status==='FIXED'?badge('Fixed','pass'):x.status==='REOPENED'?badge('Came back','high'):badge('Open','high'))+'<div class="tn-rpt-ev">'+Number(x.count)+' element(s)'+(x.targets?.length?': '+esc(x.targets.slice(0,3).join(', ')):'')+'</div></div><div class="tn-rpt-loc-when">'+esc(x.environment||'')+' · '+esc(x.lastLabel||'')+'<br>'+esc(dateTime(x.lastCheckedAt))+'</div></div></li>').join('')+'</ol>'
  +'<div class="tn-rpt-fix"><strong>How to fix</strong><span>'+(g.helpUrl?'<a href="'+esc(g.helpUrl)+'" target="_blank" rel="noopener">Explanation and fix for '+esc(g.rule)+' (Deque)</a>':'See the Accessibility tab.')+'</span></div></div></article>').join('');
 // 6. Code scans: the same summary as the Code scans part of the Security report, for the Accessibility check only.
 const CS=a11yCodeScans||{repos:[],types:[],coverage:[]};
 const JOB={COMPLETED:['Ran','pass'],FAILED:['Failed','high'],PARTIAL:['Partly ran','med'],SKIPPED:['Skipped','none'],NOT_AVAILABLE:['Not available','none'],RUNNING:['Running','none'],QUEUED:['Waiting','none']};
 const num=(n,cls)=>n?'<span class="tn-sev tn-sev-'+cls+'">'+n+'</span>':'0';
 const s6=!CS.coverage.length&&!CS.repos.length?'<p class="tn-rpt-empty">No code scan with the Accessibility check yet. Tick Accessibility in a new scan on the Code scans tab to see the code problems here.</p>'
  :sub('Open problems by repository',table(['Repository','Open','Level A','Level AA','High','Medium','Low','Fixed','Came back'],CS.repos.map(x=>'<tr><td><strong>'+esc(x.repo)+'</strong></td><td class="num">'+x.open+'</td><td class="num">'+x.level_a+'</td><td class="num">'+x.level_aa+'</td><td class="num">'+num(x.high,'high')+'</td><td class="num">'+num(x.medium,'medium')+'</td><td class="num">'+num(x.low,'low')+'</td><td class="num">'+x.fixed+'</td><td class="num">'+x.reopened+'</td></tr>'),'No accessibility problem found in the code.'))
   +(CS.types.length?sub('Open problems by type',table(['Problem','WCAG','Open'],CS.types.map(x=>'<tr><td>'+esc(String(x.title||'').replace(/^./,c=>c.toUpperCase()))+'</td><td>'+esc(String(x.wcag||'—').replace(/^WCAG /,''))+'</td><td class="num">'+x.open+'</td></tr>'),'')):'')
   +sub('Latest Accessibility check of each repository',table(['Repository','Result','Problems','Note'],CS.coverage.map(c=>{const j=JOB[c.status]||[c.status,'none'];return '<tr><td>'+esc(c.repo)+'</td><td>'+badge(j[0],j[1])+'</td><td class="num">'+(c.findings_count??'—')+'</td><td class="tn-rpt-note mb-0">'+esc(c.status!=='COMPLETED'&&c.error?c.error:(c.completed_at?'Scan #'+c.scan_number+' · '+dateTime(c.completed_at):''))+'</td></tr>';}),'No check yet.'));
 // Same wrapper as the Security report: its colours, badge sizes and compact charts.
 return '<div class="tn-rpt">'+sec(1,'Summary',s1)+sec(2,'Statistics',s2)+sec(3,'Pages',s3,'The latest check of every page. Score = rules passed ÷ rules that apply to the page.')
  +sec(4,'Problems summary','<div class="tn-card tn-rpt-tablecard">'+s4+'</div>','One row per problem (rule); it lists every page where it was seen.')+sec(5,'Problem details',s5||'<p class="tn-rpt-empty">No accessibility problem found.</p>')
  +sec(6,'Code scans',s6,'Accessibility problems in the website\'s code (Code scans tab).')
  +(a11yChecklist?sec(7,'WCAG 2.2 checklist','<p class="tn-rpt-note">'+a11yChecklistSummaryText(a11yChecklist).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()+'</p>'+table(['Criterion','Level','Checked by','Result','Person check'],a11yChecklist.rows.map(r=>'<tr><td><strong>'+esc(r.id)+' '+esc(r.name)+'</strong></td><td>'+esc(r.level)+'</td><td>'+(r.automatic?r.how.filter(h=>h!=='PERSON').map(h=>esc(A11Y_HOW[h])).join(', '):'Person')+'</td><td>'+a11yCheckResult(r).replace(/<div[^>]*>(.*?)<\/div>/g,' · $1')+'</td><td class="tn-rpt-note mb-0">'+(r.person?esc((r.person.by||'')+' · '+dateTime(r.person.at)+(r.person.note?' · '+r.person.note:'')):'—')+'</td></tr>'),''),'All 55 success criteria of WCAG 2.2 levels A and AA. Automatic checks find missing or wrong things; a person checks what no tool can judge.'):'')+'</div>';
}
async function openA11yReport(){
 $('a11yReportBody').innerHTML='<p class="tn-muted">Loading the report…</p>';
 try{
  const pid=encodeURIComponent(requireProject());
  const [fd,pd,envs,sc,cs,ck]=await Promise.all([api('/api/projects/'+pid+'/accessibility/findings'),api('/api/projects/'+pid+'/accessibility/pages'),api('/api/projects/'+pid+'/environments'),api('/api/projects/'+pid+'/accessibility/scans').catch(()=>({scans:[]})),api('/api/projects/'+pid+'/accessibility/code-scans').catch(()=>null),api('/api/projects/'+pid+'/accessibility/checklist').catch(()=>null)]);
  a11yCodeScans=cs;a11yChecklist=ck;a11yAllFindings=fd.findings||[];a11yPages=pd.pages||[];state.environments=envs.environments||state.environments;a11yScans=sc.scans||a11yScans;
  const s=a11yStats(),overall=a11yOverall(s),pj=state.context?.project||{},lastScan=(sc.scans||[]).find(x=>x.status==='DONE');
  const envNames=[...new Set(s.pages.map(p=>p.environment).filter(Boolean))];
  $('a11yReportInfo').innerHTML='<tr><td><strong>'+esc(pj.name||'Project')+'</strong></td><td>'+esc(pj.reference_no||'—')+'</td><td>'+esc(envNames.join(', ')||'—')+'</td><td>'+esc(dateTime(new Date().toISOString()))+'</td><td>'+esc(lastScan?a11yScanLabel(lastScan)+' · '+dateTime(lastScan.completed_at):s.last?(s.last.lastLabel+' · '+dateTime(s.last.lastAt)):'—')+'</td><td><span class="tn-rpt-badge '+overall[1]+'">'+esc(overall[0])+'</span></td><td><span class="tn-icon-actions">'+actionIcon('download','data-a11y-report-print','Download report (PDF)')+'</span></td></tr>';
  $('a11yReportBody').innerHTML=a11yReportHtml();
 }catch(err){$('a11yReportBody').innerHTML='<p class="text-danger">'+esc(err.message)+'</p>';}
}
function printA11yReport(){
 const win=window.open('','_blank');if(!win){notice('Allow pop-ups to print the report.');return;}
 const css=[...document.querySelectorAll('link[rel="stylesheet"]')].map(l=>'<link rel="stylesheet" href="'+esc(l.href)+'">').join('');
 const title='Accessibility report · '+(state.context?.project?.name||'Project');
 const info=document.querySelector('#view-a11yreport .tn-rpt-infotable').cloneNode(true);info.querySelectorAll('tr').forEach(r=>r.lastElementChild?.remove());
 const head='<div class="tn-card tn-rpt-head2" style="margin-bottom:16px"><div class="tn-card-head"><div><h2>Accessibility report</h2></div></div>'+info.outerHTML+'</div>';
 win.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+esc(title)+'</title>'+css+'<style>body{background:#fff;margin:24px;font-family:Segoe UI,Arial,sans-serif;color:#0f172a}button{display:none!important}.tn-rpt-finding,.tn-rpt-sub{break-inside:avoid}.tn-rpt-infotable{width:100%!important;table-layout:fixed}.tn-rpt-infotable th,.tn-rpt-infotable td{white-space:normal!important;min-width:0!important;overflow-wrap:anywhere;font-size:12px;padding:6px 8px!important;vertical-align:top;text-align:left!important}@page{size:A4;margin:12mm}@media print{body{margin:0}}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body><div class="tn-rep-page">'+head+$('a11yReportBody').innerHTML+'</div></body></html>');
 win.document.close();win.focus();setTimeout(()=>win.print(),600);
}
document.addEventListener('click',async e=>{
 const t=e.target;
 const ai=t.closest('[data-a11y-report-ai]');
 if(ai){
  ai.disabled=true;ai.textContent='Writing summary…';
  try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility/report/ai',{method:'POST',body:'{}'});
   $('a11yReportAi').innerHTML='<div class="tn-rpt-ai-head"><strong>AI summary</strong></div><p>'+esc(d.summary)+'</p>'+(d.actions?.length?'<div class="tn-rpt-ai-sub">What to fix first</div><ol>'+d.actions.map(a=>'<li>'+esc(a)+'</li>').join('')+'</ol>':'');}
  catch(err){ai.disabled=false;ai.textContent='Write summary with AI';notice(err.message);}
  return;
 }
 if(t.closest('#a11yReportOpen')){show('a11yreport');return;}
 if(t.closest('[data-close-a11y-report]')){show('a11y');return;}
 if(t.closest('[data-a11y-report-print]'))printA11yReport();
});
function openA11yFinding(i){
 const x=a11yFindings[i];if(!x)return;
 $('secResultTitle').textContent=a11yWhat(x);
 $('secResultMeta').innerHTML=esc(['Accessibility · '+x.rule,x.environment,x.page].filter(Boolean).join(' · '))+' '+secTag(SEC_FINDING_STATUS,x.status)+(x.type==='REVIEW'?' <span class="tn-tag warn">Please check</span>':'');
 $('secResultBody').innerHTML='<div class="tn-case-section"><h3>What was found</h3><p>'+esc(a11yWhat(x))+'</p><p class="small">WCAG '+esc((x.wcag||[]).join(', ')||'—')+' · Level '+esc(x.level)+' · '+Number(x.count)+' element(s) on <code>'+esc(x.page)+'</code>'+(x.pageTitle?' ("'+esc(x.pageTitle)+'")':'')+'</p>'
  +(x.targets?.length?'<p class="tn-muted small mb-1">Elements (first '+x.targets.length+'):</p><ul class="tn-sensitive-list">'+x.targets.map(t=>'<li><code>'+esc(t)+'</code></li>').join('')+'</ul>':'')
  +(x.type==='REVIEW'?'<p class="tn-muted small">Check these: Accept if it is a problem, Reject (with the reason) if it is fine.</p>':'')+'</div>'
  +'<div class="tn-case-section tn-case-criteria"><h3>How to fix</h3><p>Usually fixed by: <strong>'+esc(A11Y_OWNER[x.owner]||A11Y_OWNER.UI)+'</strong></p>'+(x.helpUrl?'<p><a href="'+esc(x.helpUrl)+'" target="_blank" rel="noopener">Explanation and fix for '+esc(x.rule)+' (Deque)</a></p>':'')+'</div>'
  +'<div class="tn-case-section"><h3 title="Fixed = a later scan or run checked this page and no longer saw the problem.">Retest history</h3><ul class="tn-sensitive-list">'+(x.history||[]).slice().reverse().map(hh=>'<li>'+secTag(SEC_VERDICT,hh.verdict)+' <strong>'+esc(hh.label||'Run #'+hh.runNumber)+'</strong> <span class="tn-muted small">'+esc(dateTime(hh.at))+(hh.by?' · '+esc(hh.by):'')+'</span></li>').join('')+'</ul></div>'
  +secDecisionSection(x);
 $('secResultDialog').showModal();
}
document.addEventListener('click',async e=>{
 const t=e.target;
 const fi=t.closest('[data-a11y-finding]');if(fi){openA11yFinding(Number(fi.dataset.a11yFinding));return;}
 const acc=t.closest('[data-a11y-accept]');
 if(acc&&!acc.disabled){const x=a11yFindings[acc.dataset.a11yAccept];if(!x)return;acc.disabled=true;try{await sendA11yDecision(x.key,'ACCEPTED');}catch(err){notice(err.message);acc.disabled=false;}return;}
 const rej=t.closest('[data-a11y-reject]');
 if(rej){const x=a11yFindings[rej.dataset.a11yReject];if(!x)return;
  $('rejectDialogProblem').textContent=x.page+' · '+a11yWhat(x);$('rejectReason').value='';delete $('rejectDialog').dataset.ids;delete $('rejectDialog').dataset.secKey;$('rejectDialog').dataset.a11yKey=x.key;$('rejectDialog').showModal();$('rejectReason').focus();}
},true);
function renderSecLibrary(){
 const can=canRerun();
 const order=[...SEC_GROUPS.map(g=>g[0]),'Other'];
 $('secScenarioRows').innerHTML=[...secScenarios].sort((a,b)=>order.indexOf(secGroupOf(a))-order.indexOf(secGroupOf(b))||String(a.id).localeCompare(String(b.id),undefined,{numeric:true})).map(x=>'<tr><td><span class="tn-case-id">'+esc(x.id)+'</span> <strong>'+esc(x.title)+'</strong><div class="tn-muted small">'+esc(x.base_check==='RULE'?(x.notes||'Log in as '+(x.rule_role||'')+' · '+(x.default_targets||[]).length+' step(s)'):x.custom?(x.notes||'Based on '+x.base_check):x.expected)+'</div></td><td data-sort="'+order.indexOf(secGroupOf(x))+'">'+esc(secGroupOf(x))+'</td><td>'+esc(SECURITY_AREA_LABELS[x.category]||titleCase(x.category))+'</td><td>'+esc(owaspText(x.owasp)||'—')+'<div class="tn-muted small">'+esc(String(x.cwe||'').split(':')[0])+'</div></td><td>'+secSafetyChip(x)+'</td><td>'+(x.base_check==='RULE'?'Business rule · v'+Number(x.version)+'<div class="tn-muted small">'+(x.scope==='ALL'?'All projects':'This project')+(x.created_by_name?' · '+esc(x.created_by_name):'')+'</div>':x.custom?'Custom · v'+Number(x.version)+'<div class="tn-muted small">based on '+esc(x.base_check)+'</div>':'TestNexus')+'</td><td><span class="tn-icon-actions">'+actionIcon('eye','data-sec-scenario="'+esc(x.id)+'"','Details of '+x.id)+(can&&x.custom&&(x.scope!=='ALL'||x.mine)?actionIcon('edit','data-sec-custom-edit="'+esc(x.id)+'"','Edit '+x.id)+actionIcon('remove','data-sec-custom-remove="'+esc(x.id)+'"','Delete '+x.id):'')+'</span></td></tr>').join('')||'<tr><td colspan="6" class="tn-empty">No scenarios.</td></tr>';
}
// Scenario details: every field of the library entry (requirement section 4).
function openSecScenario(id){
 const x=secScenarios.find(v=>v.id===id);if(!x)return;
 const li=a=>(Array.isArray(a)&&a.length?'<ul>'+a.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>':'<p class="tn-muted">—</p>');
 $('secResultTitle').textContent=x.id+' · '+x.title;
 $('secResultMeta').textContent=[x.base_check==='RULE'?'Business rule · version '+x.version:x.custom?'Custom · version '+x.version+' · based on '+x.base_check:'TestNexus · version '+x.version,SECURITY_AREA_LABELS[x.category]||x.category,owaspText(x.owasp),String(x.cwe||'').split(':')[0]].filter(Boolean).join(' · ');
 $('secResultBody').innerHTML=(x.base_check==='RULE'?'<div class="tn-case-section"><h3>Business rule</h3><p>Log in as <strong>'+esc(x.rule_role||'')+'</strong> · '+(x.scope==='ALL'?'All projects':'This project')+(x.created_by_name?' · made by '+esc(x.created_by_name):'')+'</p><pre class="tn-rule-pre">'+esc((x.default_targets||[]).join('\n'))+'</pre>'+(x.notes?'<p class="tn-muted small">'+esc(x.notes)+'</p>':'')+'</div>':x.custom?'<div class="tn-case-section"><h3>Notes and addresses</h3><p>'+esc(x.notes||'—')+'</p>'+li(x.default_targets)+'</div>':'')
  +'<div class="tn-case-section"><h3>Safety</h3><p>'+secTag(SEC_SAFETY,x.safety)+' <span class="tn-muted small">Applies to: '+esc((x.application_types||[]).join(', '))+'</span></p></div>'
  +'<div class="tn-case-section"><h3>Preconditions</h3>'+li(x.preconditions)+'</div><div class="tn-case-section"><h3>Test identities</h3>'+li(x.identities)+'</div><div class="tn-case-section"><h3>Test data</h3>'+li(x.test_data)+'</div>'
  +'<div class="tn-case-section"><h3>Steps</h3>'+li(x.steps)+'</div><div class="tn-case-section tn-case-criteria"><h3>Expected security behaviour</h3><p>'+esc(x.expected)+'</p></div>'
  +'<div class="tn-case-section"><h3>Assertions</h3>'+li(x.assertions)+'</div><div class="tn-case-section"><h3>Evidence recorded</h3>'+li(x.evidence)+'</div>'
  +'<div class="tn-case-section"><h3>Cleanup</h3><p>'+esc(x.cleanup||'—')+'</p></div><div class="tn-case-section"><h3>How to fix a failure</h3><p>'+esc(x.remediation||'—')+'</p></div><div class="tn-case-section"><h3>References</h3>'+li(x.refs)+'</div>';
 openChildDialog('secResultDialog','secLibraryDialog');
}
// Business rule roles: dropdowns of the test-user roles saved in this project's environments (like Log in as on a story).
let secRuleRoleList=[];
function secRuleFillRoles(keep){
 const roles=[...secRuleRoleList];if(keep&&!roles.some(r=>r.toLowerCase()===keep.toLowerCase()))roles.push(keep);
 $('secRuleRole').innerHTML='<option value="">Choose role…</option>'+roles.map(r=>'<option>'+esc(r)+'</option>').join('');$('secRuleRole').value=keep||'';
 secRuleRolesUsed();
}
function secRuleRolesUsed(){
 const main=$('secRuleRole').value,used=[...new Set([main,...$('secRuleSteps').value.split(/\r?\n/).map(l=>(l.trim().match(/^as\s+([^:]+?)\s*:/i)||[])[1]).filter(Boolean).map(r=>r.trim())].filter(Boolean))];
 const has=r=>secRuleRoleList.some(v=>v.toLowerCase()===r.toLowerCase());
 $('secRuleRolesUsed').innerHTML=used.length?'Roles used: '+used.map(r=>has(r)?esc(r)+' <span class="text-success">✓</span>':'<span class="text-danger">'+esc(r)+' ⚠ no test user</span>').join(', '):'';
}
$('secRuleRole')?.addEventListener('change',secRuleRolesUsed);
$('secRuleSteps')?.addEventListener('input',()=>{secRuleRolesUsed();secRuleScopeCheck();});
// All projects only when every step uses a [name] (no real addresses); moving a shared rule back to this project warns.
function secRuleScopeCheck(){
 const lines=$('secRuleSteps').value.split(/\r?\n/).map(l=>l.trim()).filter(Boolean),real=lines.some(l=>!/\[[^\]]{1,60}\]\s*$/.test(l));
 const allBox=document.querySelector('input[name="secRuleScope"][value="ALL"]'),was=$('secCustomDialog').dataset.scopeWas||'';
 if(allBox){allBox.disabled=real&&lines.length>0&&!allBox.checked;}
 const all=document.querySelector('input[name="secRuleScope"]:checked')?.value==='ALL',msg=$('secRuleScopeMsg');
 const text=all&&real&&lines.length?'This rule has real addresses, so it cannot be shared with all projects. Replace each address with a name in [brackets], e.g. must be refused: [approve request].'
  :!all&&real&&lines.length?'"All projects" is off because the steps have real addresses. To share the rule, replace them with names in [brackets].'
  :was==='ALL'&&!all?'Other projects will no longer see this rule. Their stories that use it stop running it.':'';
 msg.textContent=text;msg.hidden=!text;if(text)$('secRuleAllNote').hidden=true;
}
function secRuleScopeHint(){const all=document.querySelector('input[name="secRuleScope"]:checked')?.value==='ALL';$('secRuleAllNote').hidden=!all;secRuleScopeCheck();$('secRuleSteps').placeholder=all?'create: [create request]\nmust be refused: [approve request]\nas Manager: must work: [approve request]':'create: POST /api/leave {"days":2}\nmust be refused: POST /api/leave/{id}/approve\nas Manager: must work: POST /api/leave/{id}/approve';}
function openSecCustom(id){
 const x=id?secScenarios.find(v=>v.id===id):null,builtIn=secScenarios.filter(v=>!v.custom&&['AUTH-001','AUTH-002','TLS-001'].includes(v.id));
 $('secCustomTitle').textContent=x?'Edit '+x.id+' (saves a new version)':'Add custom scenario';$('secCustomDialog').dataset.editId=x?x.id:'';
 // Business rule (requirement 3.9 + 4): the team's own steps with an expected result, for this project or all projects.
 $('secCustomBase').innerHTML='<option value="RULE">Business rule · your own steps</option>'+builtIn.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.id+' · '+v.title)+'</option>').join('');
 $('secCustomBase').disabled=!!x;
 secRuleRoleList=[];secRuleFillRoles(x?.rule_role||'');$('secRuleSteps').value=x?.base_check==='RULE'?(x.default_targets||[]).join('\n'):'';
 $('secCustomDialog').dataset.scopeWas=x?.base_check==='RULE'?x.scope:'';
 for(const r of document.querySelectorAll('input[name="secRuleScope"]')){r.checked=r.value===(x?.scope||'PROJECT');r.disabled=false;r.onchange=secRuleScopeHint;}
 secRuleScopeHint();
 api('/api/projects/'+encodeURIComponent(requireProject())+'/environments').then(d=>{secRuleRoleList=[...new Set((d.environments||[]).flatMap(e=>(e.test_users||[]).filter(u=>u.role&&u.hasPassword).map(u=>u.role)))];secRuleFillRoles(x?.rule_role||'');}).catch(()=>{});
 $('secCustomName').value=x?.title||'';$('secCustomBase').value=x?.base_check||'RULE';$('secCustomTargets').value=(x?.default_targets||[]).join('\n');$('secCustomNotes').value=x?.notes||'';$('secCustomError').hidden=true;
 const sync=()=>{const rule=$('secCustomBase').value==='RULE';$('secRuleWrap').hidden=!rule;$('secCustomTargetsWrap').hidden=rule||!(SEC_NEED[$('secCustomBase').value]||[])[0];$('secCustomIntro').textContent=rule?'Your own business rule: the steps TestNexus does on the website and what must happen. A step that does not behave as written fails the test.':'Your own scenario, always based on a TestNexus check so it runs for real.';$('secCustomName').placeholder=rule?'Example: An employee cannot approve their own leave':'Example: Customer portal pages need login';};$('secCustomBase').onchange=sync;sync();
 openChildDialog('secCustomDialog','secLibraryDialog');
}
document.addEventListener('click',async e=>{
 const t=e.target;
 const fi=t.closest('[data-sec-finding]');if(fi){openSecFinding(Number(fi.dataset.secFinding));return;}
 const fr=t.closest('[data-sec-finding-run]');if(fr){state.runId=fr.dataset.secFindingRun;show('run');return;}
 if(t.closest('#secLibraryOpen')){try{await loadSecScenarios();renderSecLibrary();$('secLibraryDialog').showModal();}catch(err){notice(err.message);}return;}
 if(t.closest('[data-close-sec-library]')||t===$('secLibraryDialog')){$('secLibraryDialog').close();return;}
 if(t.closest('[data-sec-scenario]')){openSecScenario(t.closest('[data-sec-scenario]').dataset.secScenario);return;}
 if(t.closest('[data-close-sec-result]')||t===$('secResultDialog')){$('secResultDialog').close();return;}
 if(t.closest('#secCustomAdd')){openSecCustom(null);return;}
 if(t.closest('[data-sec-custom-edit]')){openSecCustom(t.closest('[data-sec-custom-edit]').dataset.secCustomEdit);return;}
 if(t.closest('[data-sec-custom-cancel]')||t===$('secCustomDialog')){$('secCustomDialog').close();return;}
 const del=t.closest('[data-sec-custom-remove]');
 if(del){
  const id=del.dataset.secCustomRemove;
  if(!await confirmDanger({title:'Delete this scenario?',message:'Do you want to delete the custom scenario '+id+'?',note:'Its past runs and their results are kept.',confirmLabel:'Delete scenario'}))return;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/scenarios/'+encodeURIComponent(id),{method:'DELETE'});await loadSecScenarios();renderSecLibrary();notice('Scenario deleted.','success');}catch(err){notice(err.message);}
  return;
 }
 const save=t.closest('[data-sec-custom-save]');
 if(save){
  const editId=$('secCustomDialog').dataset.editId;save.disabled=true;$('secCustomError').hidden=true;
  try{
   await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/scenarios'+(editId?'/'+encodeURIComponent(editId):''),{method:editId?'PUT':'POST',body:JSON.stringify({title:$('secCustomName').value,baseCheck:$('secCustomBase').value,targets:$('secCustomTargets').value,notes:$('secCustomNotes').value,scope:document.querySelector('input[name="secRuleScope"]:checked')?.value||'PROJECT',role:$('secRuleRole').value,steps:$('secRuleSteps').value})});
   $('secCustomDialog').close();await loadSecScenarios();renderSecLibrary();notice(editId?'Saved as a new version.':($('secCustomBase').value==='RULE'?'Business rule added.':'Custom scenario added.'),'success');
  }catch(err){$('secCustomError').textContent=err.message;$('secCustomError').hidden=false;}
  finally{save.disabled=false;}
  return;
 }
});
// ---- Environments tab: same list as the old Environments page, inside the project ----
async function loadEnvironments(){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/environments');
 state.environments=d.environments||[];state.envCanManage=!!d.canManage;state.securityStop=d.securityStop||null;state.a11yPause=d.a11yPause||null;
 renderEnvironments();
}
const securityModeTag=m=>({OFF:'<span class="tn-tag" title="No security checks or tests">Off</span>',ACTIVE:'<span class="tn-tag danger" title="Attack-style security tests allowed (approved)">Active · approved</span>',STOPPED:'<span class="tn-tag danger" title="Emergency stop is on for this project">Stopped</span>'}[m]||'<span class="tn-tag success" title="Only watching normal test traffic; safe everywhere">Passive (safe)</span>');
document.addEventListener('change',async e=>{
 if(e.target.id!=='envSecurityToggle')return;
 const pause=!e.target.checked;
 if(pause&&!await confirmDanger({title:'Pause security testing?',message:'Do you want to pause all security checks for this project now?',note:'Use this when the client asks to stop. Normal functional tests still run. You can turn it on again at any time.',confirmLabel:'Pause security testing'})){e.target.checked=true;return;}
 try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/security-stop',{method:'POST',body:JSON.stringify({stop:pause})});await loadEnvironments();notice(pause?'Security testing paused for this project.':'Security testing is on again.','success');}catch(err){e.target.checked=!pause;notice(err.message);}
});
document.addEventListener('change',async e=>{
 if(e.target.id!=='envA11yToggle')return;
 const pause=!e.target.checked;
 if(pause&&!await confirmDanger({title:'Pause accessibility testing?',message:'Do you want to pause all accessibility checks for this project now?',note:'No accessibility scans or checks run in any environment until it is turned on again. Normal tests still run.',confirmLabel:'Pause accessibility testing'})){e.target.checked=true;return;}
 try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/accessibility-pause',{method:'POST',body:JSON.stringify({pause})});await loadEnvironments();notice(pause?'Accessibility testing paused for this project.':'Accessibility testing is on again.','success');}catch(err){e.target.checked=!pause;notice(err.message);}
});
function renderEnvironments(){
 const list=state.environments||[],manage=state.envCanManage;
 $('envCount').textContent=list.length;
 $('envCreate').hidden=!manage;
 // Project switches (requirement section 6, emergency stop): Security testing and Accessibility testing On / Paused for the whole
 // project (project managers), with a short note while paused.
 const stop=state.securityStop,a11yPause=state.a11yPause;
 $('envSecurityToggleWrap').hidden=!manage;$('envSecurityToggle').checked=!stop;$('envSecurityToggleText').textContent='Security testing: '+(stop?'Paused':'On');
 $('envSecurityBanner').hidden=!stop;
 $('envSecurityBanner').textContent=stop?'Security testing is paused for this project by '+(stop.by||'a project manager')+' since '+dateTime(stop.at)+'. No security checks run until it is turned on again. Normal tests still run.':'';
 $('envA11yToggleWrap').hidden=!manage;$('envA11yToggle').checked=!a11yPause;$('envA11yToggleText').textContent='Accessibility testing: '+(a11yPause?'Paused':'On');
 $('envA11yBanner').hidden=!a11yPause;
 $('envA11yBanner').textContent=a11yPause?'Accessibility testing is paused for this project by '+(a11yPause.by||'a project manager')+' since '+dateTime(a11yPause.at)+'. No accessibility scans or checks run until it is turned on again. Normal tests still run.':'';
 $('envRows').innerHTML=list.map(e=>{
  const name=e.name||'environment';
  const actions=actionIcon('eye','data-env-open="view" data-env-id="'+esc(e.id)+'"','View environment '+name)
   +(manage?actionIcon('edit','data-env-open="edit" data-env-id="'+esc(e.id)+'"','Edit environment '+name)
   +actionIcon(e.is_active?'pause':'play','data-env-toggle="'+esc(e.id)+'"',(e.is_active?'Disable':'Enable')+' environment '+name)
   +actionIcon('remove','data-env-open="delete" data-env-id="'+esc(e.id)+'"','Delete environment '+name):'');
  const updatedBy=e.updated_by_name||(Math.abs(new Date(e.updated_at)-new Date(e.created_at))<2000?e.created_by_name:'');
  return '<tr><td><strong>'+esc(name)+'</strong>'+(e.is_default?' <span class="tn-tag" title="Default environment of this project">Default</span>':'')+'</td><td>'+codeLabel(e.stage_type)+'</td><td>'+longText(e.base_url)+'</td><td><span class="tn-env-status'+(e.is_active?'':' off')+'">'+(e.is_active?'Active':'Disabled')+'</span></td><td>'+securityModeTag(stop?'STOPPED':e.security_mode)+'</td><td>'+(a11yPause?'<span class="tn-tag warn" title="Accessibility testing is paused for this project">Paused</span>':e.a11y_mode==='OFF'?'<span class="tn-tag" title="No accessibility checks">Off</span>':'<span class="tn-tag success" title="WCAG checks while the tests run; only reads pages">On · '+esc(e.a11y_level||'AA')+'</span>')+'</td><td'+(Number(e.usage?.total||0)?' title="In use: cannot be deleted or renamed, only disabled"':'')+'>'+envUsage(e.usage)+'</td>'+createdCell(e.created_by_name,e.created_at)+updatedCell(updatedBy,e.updated_at||e.created_at)+'<td><span class="tn-icon-actions">'+actions+'</span></td></tr>';
 }).join('')||'<tr><td colspan="10" class="tn-empty">No environments yet.'+(manage?' Create the first one.':'')+'</td></tr>';
}
// Usage of an environment: stories set to it, test sessions generated for it and test runs on it.
function envUsage(u){
 const n=(v,w)=>Number(v||0)+' '+w+(Number(v||0)===1?'':'s');
 return Number(u?.total||0)?n(u.stories,'story').replace('storys','stories')+' · '+n(u.sessions,'session')+' · '+n(u.runs,'run'):'<span class="tn-muted">Not used yet</span>';
}
function envFormUrl(id,mode){
 const u=new URLSearchParams({projectId:state.projectId||''});if(id)u.set('id',id);if(mode&&mode!=='edit')u.set('mode',mode);
 return '/environment-form.html?'+u.toString();
}
document.addEventListener('click',async e=>{
 if(e.target.closest('#envCreate')){openCreatePopup(envFormUrl());return;}
 const open=e.target.closest('[data-env-open]');if(open){openCreatePopup(envFormUrl(open.dataset.envId,open.dataset.envOpen));return;}
 const t=e.target.closest('[data-env-toggle]');if(!t)return;
 const env=(state.environments||[]).find(x=>String(x.id)===String(t.dataset.envToggle));if(!env)return;
 const activate=!env.is_active;
 if(!await window.TestNexusConfirm({title:(activate?'Enable':'Disable')+' environment?',message:'Do you want to '+(activate?'enable':'disable')+' '+env.name+'?',note:activate?'It becomes available for new testing again.':'It will not be offered for new testing. Past runs are kept.',confirmLabel:activate?'Enable':'Disable'}))return;
 try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/environments/'+encodeURIComponent(env.id),{method:'PATCH',body:JSON.stringify({isActive:activate,isDefault:false})});await loadEnvironments();notice('Environment '+(activate?'enabled':'disabled')+'.','success');}
 catch(err){notice(err.message);}
});
// The environment form (in the popup) reports back when it saved or deleted something.
window.addEventListener('message',async e=>{
 if(e.origin!==location.origin||e.data?.type!=='tn-env-form')return;
 $('createDialog').close();$('createFrame').src='about:blank';
 if(!e.data.changed)return;
 try{await loadEnvironments();await loadWorkspace();show('environments','none');if(e.data.message)notice(e.data.message,'success');}catch(err){notice(err.message);}
});
// ---- Run details page: the run's test cases with their up-to-date status ----
const runPage={data:null,shots:[],viewList:[],caseShots:[],shotIndex:0,urls:[]};
document.addEventListener('click',e=>{
 const open=e.target.closest('[data-open-run]');if(open){state.runId=open.dataset.openRun;show('run');return;}
 if(e.target.closest('#runPageBack')){show('executions');return;}
});
// Error text in the report: the message without the internal code trace ("at plainCheck (webpack://…)" lines).
const reportError=m=>{const lines=String(m||'').split('\n').filter(l=>!/^\s*at\s/.test(l)&&!/(webpack|__cypress|cypress_runner)/i.test(l));return lines.join('\n').trim().slice(0,1200)||failReason(m);};
// API tests are saved as "AI TestPilot REST API tests [TC001] Title": only the title is shown (old runs too).
const caseTitle=t=>String(t||'').replace(/^.*?\[TC[\w-]*\]\s*/i,'').replace(/^Test execution\s+\S+\s+-\s+/i,'');
const secs=ms=>ms==null?'—':(Number(ms)/1000).toFixed(1)+' s';
function evidenceOf(r){const e=r.evidence_json?.evidence||r.evidence_json||{};const ok=u=>typeof u==='string'&&(u.startsWith('/api/artifacts/')||/^\/api\/projects\/[^/]+\/run-evidence\//.test(u));return {shot:ok(e.screenshotUrl)?e.screenshotUrl:'',video:ok(e.videoUrl)?e.videoUrl:''};}
async function loadRunPage(){
 if(!state.runId){show('executions','replace');return;}
 for(const u of runPage.urls)URL.revokeObjectURL(u);runPage.urls=[];
 $('runResultsBody').innerHTML='<tr><td colspan="10" class="tn-empty">Loading run…</td></tr>';
 const g=await api('/api/projects/'+encodeURIComponent(requireProject())+'/runs/'+encodeURIComponent(state.runId)+'/group');
 runPage.group=g;state.runId=g.run.id; // always the run itself (attempt 1)
 const run=g.run,project=state.context?.project||{};
 $('runPageTitle').textContent='Run #'+run.run_number;
 $('runPageMeta').textContent=[run.environment,'Times run: '+g.attempts.length].filter(Boolean).join(' · ');
 // breadcrumb: Projects › project › Runs & reports › Run #N
 $('breadcrumb').innerHTML='<a href="/workspace.html#projects">Projects</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'details'))+'">'+esc(project.name||'Project')+'</a><span aria-hidden="true">›</span><a href="'+esc(projectRoute(state.projectId,'executions'))+'">Runs &amp; reports</a><span aria-hidden="true">›</span><span aria-current="page">Run #'+esc(run.run_number)+'</span>';
 renderRunResults();
}
const resultTag=passed=>'<span class="tn-result '+(passed?'pass':'fail')+'">'+(passed?'Passed':'Failed')+'</span>';
// Sensitive data the website sent during a test (requirement: "the user is not sending a password or API keys in headers").
// Only names are saved, never values.
const SENSITIVE_TEXT={
 PASSWORD_HEADER:x=>['Password or secret sent in the header "'+x.name+'"','CWE-522','Send a password only once, in the body of an HTTPS login request, and use a token after that. Headers are saved in server and proxy logs.'],
 BASIC_AUTH:()=>['User name and password sent in the Authorization header (Basic login)','CWE-522','The password goes with every request and is only encoded, not encrypted. Log in once and use a token instead.'],
 KEY_HEADER:x=>['API key or token sent in the header "'+x.name+'"','CWE-200','Anyone using the website can read it in the browser. Keep secret keys on the server; use only public, limited keys in the browser.'],
 URL_PARAM:x=>['"'+x.name+'" sent in the web address','CWE-598','Web addresses are saved in browser history and server logs. Send it in a header or the request body instead.'],
 NO_HTTPS:()=>['Login data sent without HTTPS (not encrypted)','CWE-319','Anyone on the network can read it. Use HTTPS for every page and request.'],
 // Security response headers of the website (requirement: "headers security", OWASP A05 Security Misconfiguration).
 NO_CSP:()=>['No Content-Security-Policy header','CWE-693 · A05','Without it, injected scripts (XSS) can run freely. Add a Content-Security-Policy that allows only the own scripts of the site.'],
 NO_FRAME_PROTECTION:()=>['Page can be shown inside another site (clickjacking)','CWE-1021 · A05','Add X-Frame-Options: DENY (or CSP frame-ancestors self) so other sites cannot frame the page and trick users into clicks.'],
 NO_NOSNIFF:()=>['X-Content-Type-Options: nosniff is missing','CWE-693 · A05','Add it so the browser does not guess file types (a file could otherwise run as a script).'],
 NO_REFERRER_POLICY:()=>['No Referrer-Policy header','CWE-200 · A05','Add Referrer-Policy: strict-origin-when-cross-origin so full page addresses (with ids or tokens) are not sent to other sites.'],
 NO_HSTS:()=>['No Strict-Transport-Security (HSTS) header','CWE-319 · A02','Add HSTS so browsers always use HTTPS for this site and cannot be pushed back to plain HTTP.'],
 SERVER_INFO:x=>['The "'+x.name+'" header reveals the server software','CWE-200 · A05','Remove it or hide the version: attackers use it to look up known holes for that exact version.'],
 COOKIE_NO_HTTPONLY:x=>['Cookie "'+x.name+'" can be read by page scripts (no HttpOnly)','CWE-1004 · A05','Add HttpOnly to login / session cookies so an XSS attack cannot steal them.'],
 COOKIE_NO_SECURE:x=>['Cookie "'+x.name+'" may be sent without HTTPS (no Secure)','CWE-614 · A02','Add Secure so the cookie is only sent over HTTPS.'],
 COOKIE_NO_SAMESITE:x=>['Cookie "'+x.name+'" has no SameSite setting','CWE-1275 · A01','Add SameSite=Lax (or Strict) so other sites cannot make the browser send it (CSRF).'],
 CSP_REPORT_ONLY:()=>['Content-Security-Policy is only in report-only mode','CWE-693 · A05','Report-only blocks nothing. After checking its reports, send it as Content-Security-Policy so it really protects the page.'],
 WEAK_CSP:x=>['Weak Content-Security-Policy ('+x.name+')','CWE-693 · A05','A policy that allows inline or any-site scripts does not stop XSS. Use nonces or hashes instead of unsafe-inline, and list only trusted script sources.'],
 WEAK_REFERRER_POLICY:x=>['Weak Referrer-Policy ('+x.name.replace(/^Referrer-Policy: /,'')+')','CWE-200 · A05','This value sends full page addresses to other sites. Use strict-origin-when-cross-origin or no-referrer.'],
 NO_PERMISSIONS_POLICY:()=>['No Permissions-Policy header','CWE-693 · A05','Add Permissions-Policy (e.g. camera=(), microphone=(), geolocation=()) so pages and embedded content cannot use browser features they do not need.'],
 WEAK_HSTS:x=>['Short HSTS time ('+x.name+')','CWE-319 · A02','Use max-age of at least 15552000 (180 days), better 31536000, so browsers keep using HTTPS.'],
 CACHEABLE_SENSITIVE:()=>['Logged-in page or data can be cached','CWE-525 · A04','Pages and API answers of a logged-in user may stay in browser or proxy caches. Send Cache-Control: no-store (or private) on them.'],
 COOKIE_SAMESITE_NONE:x=>['Cookie "'+x.name+'" is SameSite=None without Secure','CWE-1275 · A01','Browsers reject or mishandle it, and it is sent with requests from other sites. Add Secure, or use SameSite=Lax.'],
 COOKIE_WIDE_SCOPE:x=>['Cookie "'+x.name+'" is shared with all sub-domains (Domain=)','CWE-1275 · A05','Any sub-domain (also less secure ones) receives it. Leave out Domain= so the cookie stays on this host only.'],
 COOKIE_SENSITIVE_DATA:x=>['Cookie "'+x.name+'" seems to hold sensitive data','CWE-315 · A04','Cookies are stored on the device and sent with every request. Keep only a random session id in the cookie and the data on the server.'],
 CORS_NULL_ORIGIN:()=>['CORS allows the "null" origin','CWE-942 · A05','Sandboxed pages and local files use the null origin, so any site can use it. Allow only your own site addresses.'],
 CORS_ANY_ORIGIN:()=>['Any website may read responses with the login of the user (CORS * with credentials)','CWE-942 · A05','Allow only your own site addresses in Access-Control-Allow-Origin.'],
};
const REQUEST_KINDS=new Set(['PASSWORD_HEADER','BASIC_AUTH','KEY_HEADER','URL_PARAM','NO_HTTPS']);
const headerTag=n=>n?' <span class="tn-tag warn" title="The responses of the website miss security headers or set unsafe cookies (OWASP A05). Open the test case for details.">Security headers ('+n+')</span>':'';
// Security test that could not test (no proof): setup is missing, not a bug in the website.
const setupTag=on=>on?' <span class="tn-tag neutral" title="The security test could not test the website (e.g. a test user or the permission switch is missing). This is not a bug in the website: fix the setup and run it again.">Setup needed</span>':'';
const sensitiveTag=n=>n?' <span class="tn-tag danger" title="The website sent a password, API key or token in a request header or web address during this test. Open the test case for details.">Sensitive data sent ('+n+')</span>':'';
// part 'REQUEST' = what the website sent; 'RESPONSE' = the website's security headers and cookies.
// Security scenario test case: the summary and each address with its verdict and proof.
function secCaseResults(ev){
 const e=ev||{},list=Array.isArray(e.securityResults)?e.securityResults:[],V={VULNERABLE:['Vulnerable','danger'],SECURE:['Secure','success']};
 const proof=x=>[x.status!=null?'HTTP '+x.status:'',x.redirectTo?'→ '+x.redirectTo:'',x.title?'"'+x.title+'"':'',x.size?x.size+' bytes':'',x.loginForm===true?'login form shown':x.loginForm===false?'no login form':''].filter(Boolean).join(' · ');
 return '<p class="small">'+esc(e.securitySummary||'')+'</p>'+(list.length?'<ul class="tn-sensitive-list">'+list.map(x=>{const [t,c]=V[x.verdict]||[titleCase(x.verdict),''];return '<li><span class="tn-tag'+(c?' '+c:'')+'">'+esc(t)+'</span> '+urlCell(x.target)+(x.cwe?'<span class="tn-muted small"> · '+esc(String(x.cwe).split(':')[0])+' · '+esc(owaspText(x.owasp))+'</span>':'')+'<div class="small">'+esc(x.message)+'</div><div class="tn-muted small">Proof: '+esc(proof(x.evidence||{}))+'</div></li>';}).join('')+'</ul>':'');
}
function sensitiveList(evidence,part='REQUEST'){
 const e=evidence?.evidence||evidence||{},items=(Array.isArray(e.sensitiveData)?e.sensitiveData:[]).filter(x=>REQUEST_KINDS.has(x.kind)===(part==='REQUEST'));
 if(!items.length)return part==='REQUEST'?'<p class="tn-muted">None found in the last run: no password, API key or token was sent in a request header or web address.</p>':'<p class="tn-muted">No problem found in the last run: security headers, cookies and CORS of the pages visited were fine.</p>';
 return '<ul class="tn-sensitive-list">'+items.map(x=>{const t=(SENSITIVE_TEXT[x.kind]||(()=>[x.kind,'','']))(x);
  return '<li><span class="tn-tag '+(x.severity==='HIGH'?'danger':'warn')+'">'+esc(titleCase(x.severity||'MEDIUM'))+'</span> <strong>'+esc(t[0])+'</strong><div class="tn-muted small">'+esc((x.method||'')+' '+(x.address||''))+(t[1]?' · '+esc(t[1]):'')+'</div><div class="small">'+esc(t[2])+'</div></li>';}).join('')+'</ul>';
}
const attemptLabel=n=>'Attempt '+n;
// Test cases: latest result across all attempts.
function renderRunResults(){
 const g=runPage.group;$('runCasesCount').textContent=g.cases.length;
 $('runResultsBody').innerHTML=g.cases.map(r=>'<tr><td><span class="tn-case-id">'+esc(r.external_case_id||'—')+'</span> '+esc(caseTitle(r.title))+'</td><td data-sort="'+(/^ai/i.test(r.source||'')?'AI':'Manual')+'">'+sourceTag(r.source)+'</td><td>'+esc((x=>/^(ui|api)$/i.test(String(x||''))?String(x).toUpperCase():x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—')(r.test_category))+'</td><td>'+esc((x=>x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—')(r.scenario_type))+'</td><td>'+(r.priority?priorityTag(r.priority):'—')+'</td><td data-sort="'+(r.passed?1:0)+'">'+resultTag(r.passed)+setupTag(!r.passed&&r.setup_needed)+(r.passed?'':taskChip(failureTaskFor(g.run?.session_id,r.external_case_id)))+sensitiveTag(r.sensitive_count)+headerTag(r.header_count)+'</td><td data-sort="'+Number(r.times_run||1)+'">'+Number(r.times_run||1)+'</td>'+createdCell(r.case_created_by_name,r.case_created_at)+updatedCell(r.latest_by_name,r.latest_completed_at,r.case_created_by_name,r.case_created_at)+'<td><span class="tn-icon-actions">'+actionIcon('eye','data-open-case="'+esc(r.external_case_id||'')+'"','Details and run history of '+(r.external_case_id||'this test case'))+(canRerun()?actionIcon('play','data-rerun-case="'+esc(r.external_case_id||'')+'"','Re-run '+(r.external_case_id||'this test case')):'')+'</span></td></tr>').join('')||'<tr><td colspan="10" class="tn-empty">No test cases were recorded for this run.</td></tr>';
}
// One attempt's results, for its PDF report (kept apart from the run page).
const reportRun={data:null,shots:[],runId:'',label:''};
async function loadRunData(runId,label=''){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/runs/'+encodeURIComponent(runId)+'/details');
 reportRun.data=d;reportRun.runId=runId;reportRun.label=label||('Run #'+d.run.run_number);reportRun.shots=d.results.map(r=>({r,...evidenceOf(r)})).filter(x=>x.shot);
 return d;
}
async function authedUrl(url){const r=await fetch(url,{headers:{Authorization:'Bearer '+token()}});if(!r.ok)throw Error('missing');const u=URL.createObjectURL(await r.blob());runPage.urls.push(u);return u;}
// Short failure reason for tables: first line, without internal tags like [TN_ITEM=...] or "AssertionError:".
const failReason=m=>{const t=String(m||'').split('\n')[0].replace(/\[[A-Z_]+=[^\]]*\]/g,'').replace(/^\s*\w*Error:\s*/,'').replace(/\s+/g,' ').trim();return t.length>110?t.slice(0,110)+'…':t;};
// ---- Test case popup: Details (steps, test data, passing criteria) and Run history ----
function showCaseTab(name){for(const b of document.querySelectorAll('[data-case-tab]')){const on=b.dataset.caseTab===name;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;$('casePanel'+b.dataset.caseTab).hidden=!on;}}
const titleCase=v=>String(v||'').toLowerCase().replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());
function stepText(st){
 if(typeof st==='string')return esc(st);
 const action=titleCase(st?.action||'Step'),target=st?.target?' <code>'+esc(st.target)+'</code>':'',value=st?.value!=null&&st.value!==''?' with <code>'+esc(String(st.value))+'</code>':'';
 return '<strong>'+esc(action)+'</strong>'+target+value;
}
async function openCase(caseId){
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/runs/'+encodeURIComponent(state.runId)+'/cases/'+encodeURIComponent(caseId));
 const tc=d.testCase,h=d.history,last=h[0];
 const title=caseTitle(tc?.title||last?.title||caseId);
 $('caseViewerTitle').innerHTML='<span class="tn-case-id">'+esc(caseId)+'</span> '+esc(title);
 $('caseViewerMeta').textContent=[tc?.source?(/^ai/i.test(tc.source)?'Created with AI':'Written manually'):'',tc?.category?titleCase(tc.category):'',tc?.type?titleCase(tc.type):'',tc?.priority?titleCase(tc.priority)+' priority':'',tc?.review?.status==='CONFIRMED'?'Approved'+(tc.review.confirmedAt?' on '+dateTime(tc.review.confirmedAt):''):tc?.review?.status?titleCase(tc.review.status):'',tc?.review?.revision?'Revision '+tc.review.revision:''].filter(Boolean).join(' · ');
 {const ft=failureTaskFor(runPage.group?.run?.session_id,caseId);if(ft)$('caseViewerMeta').insertAdjacentHTML('beforeend',' · '+taskChip(ft));}
 const list=(items,ordered)=>items.length?'<'+(ordered?'ol':'ul')+'>'+items.map(x=>'<li>'+(ordered?stepText(x):esc(typeof x==='string'?x:JSON.stringify(x)))+'</li>').join('')+'</'+(ordered?'ol':'ul')+'>':'<p class="tn-muted">Not recorded</p>';
 const data=tc?Object.entries(tc.testData||{}):[];
 runPage.caseShots=h.map(x=>({r:{...x,external_case_id:caseId,title:x.title||title},meta:(((runPage.group?.attempts||[]).find(a=>a.id===x.run_id))?attemptLabel((runPage.group.attempts.find(a=>a.id===x.run_id)).attempt):'Run #'+x.run_number)+' · '+(x.executed_by_name||'Not recorded')+' · '+dateTime(x.completed_at),...evidenceOf(x)})).filter(x=>x.shot||x.video);
 $('casePanelDetails').innerHTML='<div class="tn-case-status"><span>Status</span><div>'+(last?resultTag(last.passed):'—')+'</div><span>Last run by</span><div>'+esc(last?.executed_by_name||'Not recorded')+(last?' · '+dateTime(last.completed_at):'')+'</div><span>Times run</span><div>'+h.length+'</div></div>'
  +(last&&(last.evidence_json||{}).securityResults?'<div class="tn-case-section"><h3>Security test results (last run)</h3>'+secCaseResults(last.evidence_json)+'</div>':'')
  +(last?'<div class="tn-case-section"><h3>Sensitive data in requests (last run)</h3>'+sensitiveList(last.evidence_json)+'</div>'
   +'<div class="tn-case-section"><h3>Security headers and cookies (last run)</h3>'+sensitiveList(last.evidence_json,'RESPONSE')+'</div>':'')
  +(tc?'<div class="tn-case-section"><h3>Preconditions</h3>'+list(tc.preconditions)+'</div>'
  +'<div class="tn-case-section"><h3>Test data</h3>'+(data.length?'<div class="tn-case-data">'+data.map(([k,v])=>'<code>'+esc(k)+': '+esc(typeof v==='string'?v:JSON.stringify(v))+'</code>').join('')+'</div>':'<p class="tn-muted">None</p>')+'</div>'
  +'<div class="tn-case-section"><h3>Steps</h3>'+list(tc.steps,true)+'</div>'
  +'<div class="tn-case-section tn-case-criteria"><h3>Passing criteria (expected result)</h3>'+list(tc.expectedResults)+'</div>'
  :'<p class="tn-muted">The test case details were not saved for this run.</p>');
 $('caseHistoryCount').textContent=h.length;
 $('caseHistoryBody').innerHTML=h.map(x=>{
  const i=runPage.caseShots.findIndex(s=>s.r.run_id===x.run_id);
  const why=!x.passed&&x.error_message?'<div class="tn-status-sub" title="'+esc(String(x.error_message).slice(0,600))+'">'+esc(failReason(x.error_message))+'</div>':'';
  const att=(runPage.group?.attempts||[]).find(a=>a.id===x.run_id);
  const name=att?attemptLabel(att.attempt):'Run #'+x.run_number,label=(runPage.group?'Run #'+runPage.group.run.run_number+' · ':'')+name,ev=i<0?null:runPage.caseShots[i];
  const pic=!ev?'<span class="tn-muted">Not available</span>':'<span class="tn-icon-actions">'+(ev.shot?actionIcon('image','data-case-shot="'+i+'"','Screenshot of '+name):'')+(ev.video?actionIcon('video','data-case-video="'+i+'"','Video of '+name):'')+'</span>';
  const reports='<span class="tn-icon-actions">'+actionIcon('report','data-run-report="'+esc(x.run_id)+'" data-report-label="'+esc(label)+'"','Report of '+name)+(att&&!att.has_ai_report?actionIcon('ai','aria-disabled="true" data-no-ai','No AI report was generated for '+name):actionIcon('ai','data-run-ai="'+esc(x.run_id)+'" data-report-label="'+esc(label)+'"','AI report of '+name))+'</span>';
  return '<tr><td data-sort="'+esc(x.completed_at||'')+'"><strong>'+esc(name)+'</strong></td><td>'+display(x.environment)+'</td><td>'+resultTag(x.passed)+sensitiveTag(((x.evidence_json?.evidence||x.evidence_json||{}).sensitiveData||[]).filter(s=>REQUEST_KINDS.has(s.kind)).length)+headerTag(((x.evidence_json?.evidence||x.evidence_json||{}).sensitiveData||[]).filter(s=>!REQUEST_KINDS.has(s.kind)).length)+why+'</td>'+createdCell(x.executed_by_name,x.completed_at)+'<td>'+pic+'</td><td>'+reports+'</td></tr>';
 }).join('')||'<tr><td colspan="6" class="tn-empty">This test case has not run yet.</td></tr>';
 showCaseTab('Details');
 if(!$('caseViewer').open)$('caseViewer').showModal();
}
document.addEventListener('click',e=>{
 const c=e.target.closest('[data-open-case]');if(c){openCase(c.dataset.openCase).catch(err=>notice(err.message));return;}
 const t=e.target.closest('[data-case-tab]');if(t){showCaseTab(t.dataset.caseTab);return;}
 const s=e.target.closest('[data-case-shot]');if(s){runPage.viewList=runPage.caseShots;openShot(Number(s.dataset.caseShot));return;}
 const cv=e.target.closest('[data-case-video]');if(cv){runPage.viewList=runPage.caseShots;openShot(Number(cv.dataset.caseVideo)).then(()=>$('shotViewerVideo')?.click());return;}
 const v=$('caseViewer');if(v?.open&&(e.target.closest('[data-close-case]')||e.target===v))v.close();
});
// Reports open in a new browser tab (full size). The tab is opened at once on the click, so the browser allows it;
// the report is put in it when ready. If the browser blocks new tabs, the report opens in the viewer popup instead.
function reportTab(){const w=window.open('','_blank');if(w){try{w.document.title='Preparing report…';w.document.body.innerHTML='<p style="font:15px system-ui,sans-serif;padding:32px;color:#475569">Preparing the report…</p>';}catch{}}return w;}
// AI report: opens in its own tab (scripts off, Download button at the top); falls back to the viewer popup.
const aiReport={blob:null,name:''};
async function viewAiReport(runId,label,tab=null){
 const r=await fetch('/api/projects/'+encodeURIComponent(requireProject())+'/runs/'+encodeURIComponent(runId)+'/ai-report',{headers:{Authorization:'Bearer '+token()}});
 if(!r.ok)throw Error('No AI report was generated for this run. Use "Generate AI Analysis Report" on the testing page after a run to create one.');
 const html=await r.text();
 aiReport.blob=new Blob([html],{type:'text/html'});aiReport.name='AI-report-'+String(label||'run').replace(/[^\w]+/g,'-')+'-'+String(state.context?.project?.reference_no||'project').replace(/[^\w-]+/g,'_')+'.html';
 if(tab&&!tab.closed){
  const data='data:text/html;charset=utf-8;base64,'+btoa(unescape(encodeURIComponent(html)));
  // Download sits at the top right of the report header (same place as in the AI explanation tab of a code finding).
  const bar='<a href="'+data+'" download="'+esc(aiReport.name)+'" style="display:inline-block;padding:8px 14px;border-radius:9px;background:#0f1f5c;color:#fff;font:600 13px system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px rgba(15,23,42,.25)">Download</a>';
  const withHead=html.replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"><title>'+esc('AI report · '+(label||''))+'</title>').replace('</head>','<style>#exportAnalysisExcel{display:none!important}</style></head>');
  // Older reports without the header actions area: keep the button at the top right, fixed.
  const page=withHead.includes('<div class="hero-actions">')?withHead.replace('<div class="hero-actions">','<div class="hero-actions">'+bar)
   :withHead.replace(/<body([^>]*)>/,'<body$1><div style="position:fixed;top:18px;right:18px;z-index:99">'+bar+'</div>');
  tab.location.href=URL.createObjectURL(new Blob([page],{type:'text/html'}));
  return;
 }
 $('pdfViewerTitle').textContent='AI report · '+(label||'');
 $('pdfViewerMeta').textContent=state.context?.project?.name||'';
 const f=document.createElement('iframe');f.title='AI report';f.setAttribute('sandbox','');f.srcdoc=html.replace('</head>','<style>#exportAnalysisExcel{display:none!important}</style></head>');$('pdfViewerBody').replaceChildren(f);
 $('pdfViewer').dataset.mode='ai';$('pdfViewerDownload').textContent='Download';$('pdfViewerDownload').disabled=false;
 if(!$('pdfViewer').open)$('pdfViewer').showModal();
}
function downloadAiReport(){const href=URL.createObjectURL(aiReport.blob),a=document.createElement('a');a.href=href;a.download=aiReport.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),1000);}
// ---- Re-run: a whole run (Runs list ↻ / Re-run this run) or one case (case popup). ----
// Runs again in the original session with the existing runner, so the result is saved as a new run (Run #N+1)
// with its own screenshots and reports; earlier runs are never changed.
let rerunBusy=false;
// Re-run progress: the floating progress popup (same one as the testing page, run-progress.js).
function rerunProgress(title,done,total,result){
 if(!window.TNRunPopup)return;
 window.TNRunPopup.show({title,total,completed:done,passed:Number(result?.passed||0),failed:Number(result?.failed||0),finished:!!result,
  note:result?'Saved as a new attempt.':'You can keep working while the tests run.'});
}
async function rerun(runId,caseId='',runLabel=''){
 if(rerunBusy){notice('A re-run is already in progress. Wait for it to finish.','warning');return;}
 const plan=await api('/api/projects/'+encodeURIComponent(requireProject())+'/runs/'+encodeURIComponent(runId)+'/rerun-plan',{method:'POST',body:JSON.stringify(caseId?{caseId}:{})});
 const skipped=plan.blocked.map(x=>x.caseId+' ('+x.reason+')').join(', ');
 if(!plan.caseIds.length){notice('Nothing can be re-run'+(skipped?': '+skipped:'')+'. Review the test cases on the testing page first.','warning');return;}
 const n=plan.caseIds.length,shown=runLabel||('Run #'+plan.runNumber);
 if(!await confirmDanger({title:caseId?'Re-run '+caseId+'?':'Re-run '+shown+'?',message:'This runs '+(caseId?'this test case':n+' test case'+(n===1?'':'s'))+' again'+(plan.environment?' in '+plan.environment:'')+'. The result is saved as a new attempt of '+shown+'. Earlier attempts stay as they are.',note:skipped?'Skipped: '+skipped:'',confirmLabel:'Re-run',tone:'warning'}))return;
 rerunBusy=true;if($('caseViewer').open)$('caseViewer').close();
 try{
  const started=await api('/api/test-runs/start',{method:'POST',body:JSON.stringify({sessionId:plan.sessionId,approvedIds:plan.caseIds})});
  const label='The re-run of '+shown;
  if(started.runNumber)api('/api/projects/'+encodeURIComponent(requireProject())+'/runs/'+encodeURIComponent(runId)+'/rerun-link',{method:'POST',body:JSON.stringify({runNumber:started.runNumber,caseIds:plan.caseIds})}).catch(()=>{});
  rerunProgress(label+' is running',0,n);
  let done=false;
  for(let i=0;i<240&&!done;i++){
   await new Promise(r=>setTimeout(r,2500));
   const pr=await api('/api/test-runs/progress/'+encodeURIComponent(plan.sessionId));
   done=!!pr.progress?.complete;
   if(!done&&window.TNRunPopup)window.TNRunPopup.show({title:label+' is running',total:Number(pr.progress?.total||n),completed:Number(pr.progress?.completed||0),passed:Number(pr.progress?.passed||0),failed:Number(pr.progress?.failed||0)});
   else rerunProgress(label+(Number(pr.progress?.failed)?' completed with failures':' completed'),Number(pr.progress?.completed||n),Number(pr.progress?.total||n),pr.progress||{passed:0,failed:0});
  }
  if(!done){notice(label+' is still running. Refresh this page later to see its result.','warning');return;}
  await loadWorkspace();
  const fresh=(state.context?.runs||[]).find(r=>r.session_id===plan.sessionId&&String(r.run_number)===String(started.runNumber));
  if(!fresh)notice(label+' finished. It is saved as a new attempt.','success');
  if(state.view==='run'||document.getElementById('view-run')?.classList.contains('active'))loadRunPage().catch(()=>{});
 }finally{rerunBusy=false;}
}
document.addEventListener('click',e=>{
 const r=e.target.closest('[data-rerun-run]');if(r){rerun(r.dataset.rerunRun,'',r.dataset.runLabel).catch(err=>{rerunBusy=false;notice(err.message);});return;}
 const rc=e.target.closest('[data-rerun-case]');if(rc){rerun(state.runId,rc.dataset.rerunCase,runPage.group?'Run #'+runPage.group.run.run_number:'').catch(err=>{rerunBusy=false;notice(err.message);});return;}
});
// Runs list → Actions: report (PDF viewer with download) and AI report.
document.addEventListener('click',async e=>{
 const rep=e.target.closest('[data-run-report]');
 if(rep){const tab=reportTab();try{await loadRunData(rep.dataset.runReport,rep.dataset.reportLabel);if(tab&&!tab.closed){await buildRunPdf();tab.location.href=runPdf.url;}else await viewRunPdf();}catch(err){if(tab)tab.close();notice(err.message);}return;}
 const ai=e.target.closest('[data-run-ai]');
 if(ai){const tab=reportTab();viewAiReport(ai.dataset.runAi,ai.dataset.reportLabel,tab).catch(err=>{if(tab)tab.close();notice(err.message);});}
});
// Evidence viewer: large screenshot with Previous / Next (arrow keys), case details, download, video.
async function openShot(i){
 const shots=runPage.viewList||[];if(!shots.length)return;
 runPage.shotIndex=(i+shots.length)%shots.length;const x=shots[runPage.shotIndex],r=x.r;
 $('shotViewerTitle').textContent=(r.external_case_id||'')+' · '+caseTitle(r.title);
 $('shotViewerMeta').innerHTML='<span class="tn-result '+(r.passed?'pass':'fail')+'">'+(r.passed?'Passed':'Failed')+'</span> '+esc(x.meta||'');
 $('shotViewerCount').textContent=(runPage.shotIndex+1)+' of '+shots.length;
 $('shotPrev').hidden=$('shotNext').hidden=shots.length<2;
 $('shotViewerVideo').hidden=!x.video;$('shotViewerVideo').onclick=async()=>{try{const u=await authedUrl(x.video);const v=document.createElement('video');v.src=u;v.controls=true;v.autoplay=true;$('shotViewerBody').replaceChildren(v);}catch{notice('The video is no longer available.');}};
 $('shotViewerDownload').onclick=()=>download(x.shot).catch(err=>notice(err.message));
 const err=$('shotViewerError');err.hidden=r.passed||!r.error_message;err.textContent=r.error_message?String(r.error_message).slice(0,1500):'';
 const body=$('shotViewerBody');body.innerHTML='<span class="tn-muted">Loading…</span>';
 if($('caseViewer')?.open)$('caseViewer').classList.add('tn-hidden-behind');
 if(!$('shotViewer').open)$('shotViewer').showModal();
 if(!x.shot){body.innerHTML='';$('shotViewerVideo').click();return;}
 try{const u=x.url||await authedUrl(x.shot);x.url=u;const img=new Image();img.src=u;img.alt='Screenshot of '+(r.external_case_id||'');body.replaceChildren(img);}
 catch{body.innerHTML='<div class="tn-evidence-missing"><strong>This screenshot is no longer available.</strong><span>Re-run the test to capture a new one.</span></div>';}
}
document.addEventListener('click',e=>{
 const v=$('shotViewer');if(!v?.open)return;
 if(e.target.closest('[data-close-shot]')||e.target===v)v.close();
 else if(e.target.closest('#shotPrev'))openShot(runPage.shotIndex-1);
 else if(e.target.closest('#shotNext'))openShot(runPage.shotIndex+1);
});
document.addEventListener('keydown',e=>{if(!$('shotViewer')?.open)return;if(e.key==='ArrowLeft'){e.preventDefault();openShot(runPage.shotIndex-1);}if(e.key==='ArrowRight'){e.preventDefault();openShot(runPage.shotIndex+1);}});
// Execution report → "Security observations": what the website sent and returned while the tests ran (sensitive data
// in requests; security headers, cookies and CORS). Warnings only: they do not change the results or the pass rate.
// Only names are recorded, never values. The same problem in several test cases is listed once, with those cases.
// Runs before the check existed (27 Nov 2026) say "not checked" instead of a misleading "none found".
const SECURITY_CHECK_SINCE=Date.parse('2026-11-27T13:00:00Z');
function reportSecuritySection(d){
 if(d.run?.completed_at&&Date.parse(d.run.completed_at)<SECURITY_CHECK_SINCE)return '<h4>Security observations</h4><p class="tn-report-note">Not checked: this run happened before TestNexus started checking request and response headers.</p>';
 const merged=new Map();
 for(const r of d.results||[]){
  const e=r.evidence_json?.evidence||r.evidence_json||{};
  for(const x of Array.isArray(e.sensitiveData)?e.sensitiveData:[]){
   const key=[x.kind,x.name,REQUEST_KINDS.has(x.kind)?x.address:''].join('|');
   const m=merged.get(key)||{...x,cases:new Set()};m.cases.add(r.external_case_id||'—');merged.set(key,m);
  }
 }
 const items=[...merged.values()],req=items.filter(x=>REQUEST_KINDS.has(x.kind)),res=items.filter(x=>!REQUEST_KINDS.has(x.kind));
 const sevRank={HIGH:0,MEDIUM:1,LOW:2};
 const table=list=>'<table class="tn-report-table"><thead><tr><th>Severity</th><th>Problem</th><th>CWE · OWASP</th><th>Test cases</th><th>How to fix</th></tr></thead><tbody>'
  +list.sort((a,b)=>(sevRank[a.severity]??3)-(sevRank[b.severity]??3)).map(x=>{const t=(SENSITIVE_TEXT[x.kind]||(()=>[x.kind,'','']))(x);
   return '<tr><td>'+esc(titleCase(x.severity||'MEDIUM'))+'</td><td>'+esc(t[0])+(REQUEST_KINDS.has(x.kind)&&x.address?'<div class="tn-report-small">'+esc((x.method||'')+' '+x.address)+'</div>':'')+'</td><td>'+esc(t[1]||'—')+'</td><td>'+esc([...x.cases].join(', '))+'</td><td>'+esc(t[2]||'')+'</td></tr>';}).join('')+'</tbody></table>';
 return '<h4>Security observations</h4><p class="tn-report-note">Checked automatically while the tests ran. These are warnings: they do not change the results or the pass rate. Only names are recorded, never values.</p>'
  +'<p class="tn-report-note"><strong>Sensitive data in requests:</strong> '+(req.length?req.length+' problem'+(req.length===1?'':'s')+' (a password, API key or token was sent in a request header or web address).':'none found.')+'</p>'+(req.length?table(req):'')
  +'<p class="tn-report-note"><strong>Security headers and cookies:</strong> '+(res.length?res.length+' problem'+(res.length===1?'':'s')+'.':'no problem found.')+'</p>'+(res.length?table(res):'');
}
// Report tab: an execution report built from the stored results (and the saved execution snapshot).
function runReportHtml(forPrint){
 const d=reportRun.data;if(!d)return '';const run=d.run,project=state.context?.project||{};
 const passed=Number(run.passed||0),failed=Number(run.failed||0),total=Number(run.total||passed+failed),rate=total?Math.round(passed/total*100):0;
 const row=(k,v)=>v?'<tr><th>'+esc(k)+'</th><td>'+esc(v)+'</td></tr>':'';
 const failedList=d.results.filter(r=>!r.passed);
 return '<div class="tn-report-doc">'
  +'<div class="tn-report-title"><div><div class="tn-report-eyebrow">Execution report</div><h3>'+esc(project.name||'Project')+' · '+esc(reportRun.label||('Run #'+run.run_number))+'</h3></div><span class="tn-result '+(failed?'fail':'pass')+'">'+(failed?'Failed':'Passed')+'</span></div>'
  +'<table class="tn-report-facts">'+row('Completed',dateTime(run.completed_at))+row('Environment',[run.environment,run.target_url].filter(Boolean).join(' · '))+row('Story',run.story_ref?run.story_ref+' · '+(run.story_title||''):'Whole project')+row('Executed by',run.executed_by_name||'')+row('Browser',run.browser||'')+row('Session',run.session_id||'')+'</table>'
  +'<div class="tn-report-stats"><div><b>'+total+'</b><span>Total</span></div><div class="ok"><b>'+passed+'</b><span>Passed</span></div><div class="bad"><b>'+failed+'</b><span>Failed</span></div><div><b>'+(total?rate+'%':'—')+'</b><span>Pass rate</span></div></div>'
  +'<h4>Results</h4><table class="tn-report-table"><thead><tr><th>ID</th><th>Test case</th><th>Category</th><th>Type</th><th>Priority</th><th>Result</th></tr></thead><tbody>'+d.results.map(r=>'<tr><td>'+esc(r.external_case_id||'')+'</td><td>'+esc(caseTitle(r.title))+'</td><td>'+esc((x=>/^(ui|api)$/i.test(String(x||''))?String(x).toUpperCase():x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—')(r.test_category))+'</td><td>'+esc((x=>x?String(x).charAt(0).toUpperCase()+String(x).slice(1).toLowerCase():'—')(r.scenario_type))+'</td><td>'+esc(r.priority?String(r.priority).charAt(0).toUpperCase()+String(r.priority).slice(1):'—')+'</td><td class="'+(r.passed?'ok':'bad')+'">'+(r.passed?'Passed':'Failed')+'</td></tr>').join('')+'</tbody></table>'
  +(failedList.length?'<h4>Failures</h4>'+failedList.map(r=>{const x=reportRun.shots.find(s=>s.r===r);return '<div class="tn-report-failure"><div><strong>'+esc(r.external_case_id||'')+' · '+esc(caseTitle(r.title))+'</strong>'+(r.error_message?'<pre>'+esc(reportError(r.error_message))+'</pre>':'<p>No error message was recorded.</p>')+'</div>'+(x?.url?'<img src="'+x.url+'" alt="Screenshot of '+esc(r.external_case_id||'')+'">':'')+'</div>';}).join(''):'<h4>Failures</h4><p>No failures in this run.</p>')
  +reportSecuritySection(d)
  +'<p class="tn-report-foot">'+(d.report?'Saved execution record by '+esc(d.report.recorded_by_name||'the system')+' on '+esc(dateTime(d.report.created_at))+'.':'Built from the stored run results.')+' Generated by TestNexus on '+esc(dateTime(new Date()))+'.</p>'
  +'</div>';
}
// Report as a real PDF: built in the browser, shown in the PDF viewer popup (zoom, pages, print) and downloadable.
let html2pdfReady=null,runPdf={url:'',blob:null,runId:''};
function loadHtml2pdf(){
 if(window.html2pdf)return Promise.resolve();
 return html2pdfReady||(html2pdfReady=new Promise((ok,bad)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';s.onload=ok;s.onerror=()=>{html2pdfReady=null;bad(Error('The PDF tool could not be loaded. Check the internet connection and try again.'));};document.head.appendChild(s);}));
}
async function buildRunPdf(){
 if(runPdf.blob&&runPdf.runId===reportRun.runId)return runPdf.blob;
 await loadHtml2pdf();
 for(const x of reportRun.shots.filter(s=>!s.r.passed&&!s.url)){try{x.url=await authedUrl(x.shot);}catch{}}
 const box=document.createElement('div');box.className='tn-pdf-render';box.innerHTML=runReportHtml(true);box.firstElementChild.classList.add('tn-pdf');document.body.appendChild(box);
 try{
  const blob=await window.html2pdf().set({margin:[10,10,12,10],image:{type:'jpeg',quality:0.95},html2canvas:{scale:2,useCORS:true,backgroundColor:'#ffffff'},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},pagebreak:{mode:['css','legacy'],avoid:['.tn-report-failure','.tn-report-stats','tr']}}).from(box.firstElementChild).outputPdf('blob');
  if(runPdf.url)URL.revokeObjectURL(runPdf.url);
  runPdf={blob,url:URL.createObjectURL(blob),runId:reportRun.runId};
  return blob;
 }finally{box.remove();}
}
const runPdfName=()=>String(reportRun.label||('Run '+(reportRun.data?.run?.run_number||''))).replace(/[^\w]+/g,'-')+'-'+String(state.context?.project?.reference_no||'report').replace(/[^\w-]+/g,'_')+'.pdf';
async function viewRunPdf(){
 const run=reportRun.data?.run;if(!run)return;
 $('pdfViewerTitle').textContent='Execution report · '+(reportRun.label||'Run #'+run.run_number);
 $('pdfViewerMeta').textContent=[state.context?.project?.name,dateTime(run.completed_at)].filter(Boolean).join(' · ');
 $('pdfViewer').dataset.mode='pdf';$('pdfViewerDownload').textContent='Download PDF';$('pdfViewerDownload').disabled=true;$('pdfViewerBody').innerHTML='<span>Preparing the PDF…</span>';
 if(!$('pdfViewer').open)$('pdfViewer').showModal();
 try{await buildRunPdf();}catch(err){$('pdfViewerBody').innerHTML='<span>'+esc(err.message)+'</span>';return;}
 const f=document.createElement('iframe');f.title='Execution report PDF';f.src=runPdf.url;$('pdfViewerBody').replaceChildren(f);
 $('pdfViewerDownload').disabled=false;
}
async function downloadRunPdf(){
 await buildRunPdf();
 const a=document.createElement('a');a.href=runPdf.url;a.download=runPdfName();document.body.appendChild(a);a.click();a.remove();
}
document.addEventListener('click',e=>{
 if(e.target.closest('#pdfViewerDownload')){if($('pdfViewer').dataset.mode==='ai')downloadAiReport();else downloadRunPdf().catch(err=>notice(err.message));return;}
 const d=$('pdfViewer');if(d?.open&&(e.target.closest('[data-close-pdf]')||e.target===d))d.close();
});
// ---- Teams page: company-wide teams ----
// List like Stories (+ Create, Created, Last updated). Each row: Add members, Assign project, Edit, Delete.
const ct={teams:[],team:null,detailId:''};
async function loadCompanyTeams(){
 const [d,u]=await Promise.all([api('/api/company-teams'),state.users?Promise.resolve(null):api('/api/users').catch(()=>null)]);
 if(u)state.users=u.users||[];
 ct.teams=d.teams||[];renderCompanyTeams();
 if(ct.detailId){if($('ctMembersModal').classList.contains('show'))renderTeamMembers();if($('ctProjectsModal').classList.contains('show'))renderTeamProjects();}
}
function renderCompanyTeams(){
 $('ctCount').textContent=ct.teams.length;
 $('ctRows').innerHTML=ct.teams.map(t=>{
  const faces=t.members.slice(0,4).map((m,i)=>'<span class="tn-avatar tn-avatar-'+(i%4)+'" title="'+esc(m.display_name)+'">'+esc(initialsOf(m.display_name||m.email))+'</span>').join('');
  // Only active assignments are listed here; inactive ones are under Assign project → Inactive.
  const projects=t.projects.filter(p=>p.is_active!==false).map(p=>'<span class="tn-team-chip">'+esc(p.name)+'</span>').join(' ')||'<span class="tn-muted">Not assigned</span>';
  return '<tr><td><strong>'+esc(t.name)+'</strong>'+(t.description?'<div class="tn-muted small">'+esc(t.description)+'</div>':'')+'</td><td>'+(t.members.length?'<span class="tn-ct-faces">'+faces+'</span>':'')+'<span class="tn-muted">'+(t.members.length?t.members.length+' member'+(t.members.length===1?'':'s'):'No members yet')+'</span></td><td>'+projects+'</td>'+createdCell(t.created_by_name,t.created_at)+updatedCell(t.updated_by_name,t.updated_at||t.created_at,t.created_by_name,t.created_at)+'<td><span class="tn-icon-actions">'+actionIcon('userPlus','data-ct-members="'+esc(t.id)+'"','Add members to '+t.name)+actionIcon('assign','data-ct-projects="'+esc(t.id)+'"','Assign '+t.name+' to a project')+actionIcon('edit','data-ct-edit="'+esc(t.id)+'"','Edit team '+t.name)+actionIcon('remove','data-ct-delete="'+esc(t.id)+'"','Delete team '+t.name)+'</span></td></tr>';
 }).join('')||'<tr><td colspan="6" class="tn-empty">No teams yet. Use + Create to add one.</td></tr>';
}
// Create / edit: team name and description
function openTeamForm(team){
 ct.team=team||null;
 $('ctModalTitle').textContent=team?'Edit team':'Create team';
 $('ctModalSub').textContent=team?'Change the team name or description.':'';
 $('ctSave').textContent=team?'Save changes':'Create team';
 $('ctName').value=team?.name||'';$('ctDesc').value=team?.description||'';
 bootstrap.Modal.getOrCreateInstance($('ctModal')).show();
}
const ACCOUNT_ROLE_NAMES={DEV:'Developer',QA:'QA',MANAGER:'Project manager',ADMIN:'Admin'};
const detailTeam=()=>ct.teams.find(x=>String(x.id)===ct.detailId);
// Add members popup
function renderTeamMembers(){
 const t=detailTeam();if(!t)return;
 $('ctMembersTitle').textContent='Add members · '+t.name;
 $('ctMembersCount').textContent=t.members.length;
 const inTeam=new Set(t.members.map(m=>String(m.id)));
 const people=(state.users||[]).filter(u=>u.isActive!==false&&!inTeam.has(String(u.id)));
 $('ctAddMemberSelect').innerHTML='<option value="">Choose a user…</option>'+people.map(u=>'<option value="'+esc(u.id)+'">'+esc(u.displayName||u.email)+' · '+esc(u.email||'')+'</option>').join('');
 $('ctAddMemberForm').hidden=!people.length;
 $('ctMembersBody').innerHTML=t.members.map(m=>'<tr data-search="'+esc(((m.display_name||'')+' '+(m.email||'')).toLowerCase())+'"><td><span class="tn-row-person tn-person-sm"><span class="tn-avatar tn-avatar-0" aria-hidden="true">'+esc(initialsOf(m.display_name||m.email))+'</span><span><strong>'+esc(m.display_name)+'</strong><span class="tn-member-email">'+esc(ACCOUNT_ROLE_NAMES[String(m.role||'').toUpperCase()]||m.role||'')+'</span></span></span></td><td>'+esc(m.email||'')+'</td>'+createdCell(m.added_by_name,m.added_at)+'<td><span class="tn-icon-actions">'+actionIcon('remove','data-ct-remove-member="'+esc(m.id)+'"','Remove '+m.display_name+' from '+t.name)+'</span></td></tr>').join('')||'<tr><td colspan="4" class="tn-empty">No members yet. Choose a user above and click + Add.</td></tr>';
}
// Assign project popup
function renderTeamProjects(){
 const t=detailTeam();if(!t)return;
 $('ctProjectsTitle').textContent='Assign project · '+t.name;
 $('ctProjectsCount').textContent=t.projects.length;
 const assigned=new Set(t.projects.map(p=>String(p.id)));
 const open=(state.projects||[]).filter(p=>!assigned.has(String(p.id)));
 $('ctAssignSelect').innerHTML='<option value="">Choose a project…</option>'+open.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+(p.reference_no?' · '+esc(p.reference_no):'')+'</option>').join('');
 $('ctAssignForm').hidden=!open.length;
 // Active · All · Inactive: an inactive assignment stays listed but its members get no access through this team.
 const f=ct.assignFilter||'active',inactive=t.projects.filter(p=>p.is_active===false);
 $('ctCountActive').textContent=t.projects.length-inactive.length;$('ctCountAll').textContent=t.projects.length;$('ctCountInactive').textContent=inactive.length;
 for(const b of document.querySelectorAll('[data-assign-filter]'))b.setAttribute('aria-checked',String(b.dataset.assignFilter===f));
 const shown=f==='all'?t.projects:f==='inactive'?inactive:t.projects.filter(p=>p.is_active!==false);
 $('ctProjectsBody').innerHTML=shown.map(p=>'<tr data-search="'+esc(((p.name||'')+' '+(p.reference_no||'')).toLowerCase())+'"><td><strong>'+esc(p.name)+'</strong></td><td>'+esc(p.reference_no||'—')+'</td><td>'+(p.is_active===false?'<span class="tn-tag">Inactive</span>':'<span class="tn-tag success">Active</span>')+'</td><td><select class="form-select tn-handles" data-handles-project="'+esc(p.id)+'" aria-label="Failed tests this team handles on '+esc(p.name)+'">'+HANDLE_OPTIONS.map(([v,l])=>'<option value="'+v+'"'+(v===((p.handles||[])[0]||'')?' selected':'')+'>'+l+'</option>').join('')+'</select></td>'+createdCell(p.assigned_by_name,p.assigned_at)+updatedCell(p.status_updated_by_name||p.assigned_by_name,p.status_updated_at||p.assigned_at,p.assigned_by_name,p.assigned_at)
  +'<td><span class="tn-icon-actions">'+(p.is_active===false?actionIcon('restore','data-ct-status="activate" data-project-id="'+esc(p.id)+'"','Activate '+t.name+' on '+p.name):actionIcon('pause','data-ct-status="deactivate" data-project-id="'+esc(p.id)+'"','Deactivate '+t.name+' on '+p.name))+'</span></td></tr>').join('')
  ||'<tr><td colspan="6" class="tn-empty">'+(t.projects.length?(f==='inactive'?'No inactive assignments.':'No active assignments.'):'Not assigned to any project yet. Choose a project above and press + Add.')+'</td></tr>';
}
async function saveTeamLists(t,memberIds,projectIds,message){
 await api('/api/company-teams/'+encodeURIComponent(t.id),{method:'PUT',body:JSON.stringify({name:t.name,description:t.description||'',memberIds,projectIds})});
 notice(message,'success');await loadCompanyTeams();
}
function openTeamPopup(kind,id){
 ct.detailId=String(id);
 if(kind==='members'){renderTeamMembers();bootstrap.Modal.getOrCreateInstance($('ctMembersModal')).show();}
 else{renderTeamProjects();bootstrap.Modal.getOrCreateInstance($('ctProjectsModal')).show();}
}
document.addEventListener('click',async e=>{
 if(e.target.closest('#ctCreate')){openTeamForm();return;}
 const mem=e.target.closest('[data-ct-members]');if(mem){openTeamPopup('members',mem.dataset.ctMembers);return;}
 const prj=e.target.closest('[data-ct-projects]');if(prj){openTeamPopup('projects',prj.dataset.ctProjects);return;}
 const ed=e.target.closest('[data-ct-edit]');if(ed){openTeamForm(ct.teams.find(x=>String(x.id)===String(ed.dataset.ctEdit)));return;}
 const rm=e.target.closest('[data-ct-remove-member]'),un=e.target.closest('[data-ct-unassign]');
 if(rm||un){
  const t=detailTeam();if(!t)return;
  try{
   if(rm){const who=t.members.find(m=>String(m.id)===String(rm.dataset.ctRemoveMember));
    if(!await window.TestNexusConfirm({title:'Remove member?',message:'Remove '+(who?.display_name||'this person')+' from '+t.name+'?',note:t.projects.length?'They also leave the team\'s projects, unless another assigned team or a direct membership keeps them there.':'The team is not assigned to any project yet.',confirmLabel:'Remove'}))return;
    await saveTeamLists(t,t.members.map(m=>String(m.id)).filter(x=>x!==String(rm.dataset.ctRemoveMember)),t.projects.map(p=>String(p.id)),'Member removed from the team.');}
   else{const p=t.projects.find(x=>String(x.id)===String(un.dataset.ctUnassign));
    if(!await window.TestNexusConfirm({title:'Unassign project?',message:'Unassign '+t.name+' from '+(p?.name||'this project')+'?',note:'Members who are on that project only through this team will leave it.',confirmLabel:'Unassign'}))return;
    await saveTeamLists(t,t.members.map(m=>String(m.id)),t.projects.map(x=>String(x.id)).filter(x=>x!==String(un.dataset.ctUnassign)),'Team unassigned from the project.');}
  }catch(err){notice(err.message);}
  return;
 }
 const del=e.target.closest('[data-ct-delete]');if(!del)return;
 const t=ct.teams.find(x=>String(x.id)===String(del.dataset.ctDelete));if(!t)return;
 if(!await window.TestNexusConfirm({title:'Delete team?',message:'Do you want to delete the team "'+t.name+'"?',note:t.projects.length?'It is assigned to '+t.projects.length+' project(s). People who joined those projects only through this team will be removed from them.':'It is not assigned to any project.',confirmLabel:'Delete team'}))return;
 try{await api('/api/company-teams/'+encodeURIComponent(t.id),{method:'DELETE'});notice('Team deleted.','success');await loadCompanyTeams();}catch(err){notice(err.message);}
});
document.addEventListener('submit',async e=>{
 const id=e.target.id;if(!['ctForm','ctAddMemberForm','ctAssignForm'].includes(id))return;e.preventDefault();
 try{
  if(id==='ctForm'){
   const name=$('ctName').value.trim(),description=$('ctDesc').value.trim();
   if(ct.team){await api('/api/company-teams/'+encodeURIComponent(ct.team.id),{method:'PUT',body:JSON.stringify({name,description,memberIds:ct.team.members.map(m=>String(m.id)),projectIds:ct.team.projects.map(p=>String(p.id))})});bootstrap.Modal.getInstance($('ctModal'))?.hide();notice('Team saved.','success');await loadCompanyTeams();return;}
   await api('/api/company-teams',{method:'POST',body:JSON.stringify({name,description})});
   bootstrap.Modal.getInstance($('ctModal'))?.hide();notice('Team created. Use the row buttons to add members and assign projects.','success');
   await loadCompanyTeams();return;
  }
  const t=detailTeam();if(!t)return;
  if(id==='ctAddMemberForm'){const v=$('ctAddMemberSelect').value;if(!v){notice('Choose a user from the list first.','warning');return;}await saveTeamLists(t,[...t.members.map(m=>String(m.id)),v],t.projects.map(p=>String(p.id)),'Member added to the team.');}
  else{const v=$('ctAssignSelect').value;if(!v){notice('Choose a project from the list first.','warning');return;}await saveTeamLists(t,t.members.map(m=>String(m.id)),[...t.projects.map(p=>String(p.id)),v],'Team assigned to the project. Its members joined.');}
 }catch(err){notice(err.message);}
});
// Searchable dropdown: one box; type to filter, pick from the list. The hidden select keeps the chosen value.
document.addEventListener('click',async e=>{
 const f=e.target.closest('[data-assign-filter]');if(f){ct.assignFilter=f.dataset.assignFilter;renderTeamProjects();return;}
 const b=e.target.closest('[data-ct-status]');if(!b)return;
 const t=detailTeam(),p=t?.projects.find(x=>String(x.id)===String(b.dataset.projectId));if(!t||!p)return;
 const activate=b.dataset.ctStatus==='activate';
 if(!await confirmDanger({title:(activate?'Activate ':'Deactivate ')+t.name+' on '+p.name+'?',message:activate?'Team members get access to '+p.name+' again through this team.':'The assignment stays listed under Inactive. Members who joined '+p.name+' only through this team lose access until it is activated again.',confirmLabel:activate?'Activate':'Deactivate',tone:'warning'}))return;
 try{await api('/api/company-teams/'+encodeURIComponent(t.id)+'/projects/'+encodeURIComponent(p.id)+'/status',{method:'PATCH',body:JSON.stringify({active:activate})});notice('Assignment '+(activate?'activated':'deactivated')+'.','success');await loadCompanyTeams();renderTeamProjects();}catch(err){notice(err.message);}
});
function makeCombo(selectId,placeholder){
 const sel=$(selectId);if(!sel||sel.dataset.combo)return;sel.dataset.combo='1';sel.hidden=true;sel.removeAttribute('required');
 const wrap=document.createElement('div');wrap.className='tn-combo';
 const input=document.createElement('input');input.type='text';input.className='form-control tn-combo-input';input.placeholder=placeholder;input.autocomplete='off';
 input.setAttribute('role','combobox');input.setAttribute('aria-expanded','false');input.setAttribute('aria-label',sel.getAttribute('aria-label')||placeholder);
 const list=document.createElement('div');list.className='tn-combo-list';list.setAttribute('role','listbox');list.hidden=true;
 sel.before(wrap);wrap.append(input,list,sel);
 let active=-1;
 const items=()=>[...sel.options].filter(o=>o.value);
 const close=()=>{list.hidden=true;input.setAttribute('aria-expanded','false');active=-1;};
 const pick=o=>{sel.value=o.value;input.value=o.textContent;close();};
 const draw=()=>{
  const q=input.value.trim().toLowerCase(),found=items().filter(o=>!q||o.textContent.toLowerCase().includes(q));
  list.innerHTML=found.map((o,i)=>'<div class="tn-combo-item'+(i===active?' active':'')+'" role="option" data-value="'+esc(o.value)+'">'+esc(o.textContent)+'</div>').join('')||'<div class="tn-combo-empty">No matches</div>';
  list.hidden=false;input.setAttribute('aria-expanded','true');
 };
 input.addEventListener('focus',()=>{active=-1;draw();});
 input.addEventListener('click',()=>{if(list.hidden){active=-1;draw();}});
 input.addEventListener('input',()=>{sel.value='';active=-1;draw();});
 input.addEventListener('keydown',e=>{
  const rows=[...list.querySelectorAll('.tn-combo-item')];
  if(e.key==='ArrowDown'){e.preventDefault();if(list.hidden)draw();active=Math.min(active+1,rows.length-1);draw();}
  else if(e.key==='ArrowUp'){e.preventDefault();active=Math.max(active-1,0);draw();}
  else if(e.key==='Enter'&&!list.hidden&&active>=0){e.preventDefault();const o=items().find(x=>x.value===rows[active]?.dataset.value);if(o)pick(o);}
  else if(e.key==='Escape')close();
 });
 list.addEventListener('mousedown',e=>{const r=e.target.closest('.tn-combo-item');if(!r)return;e.preventDefault();const o=items().find(x=>x.value===r.dataset.value);if(o)pick(o);});
 input.addEventListener('blur',()=>setTimeout(close,120));
 // when the options are rebuilt (after Add), clear the box
 new MutationObserver(()=>{input.value='';sel.value='';close();}).observe(sel,{childList:true});
}
makeCombo('ctAddMemberSelect','Search users by name or email');
makeCombo('ctAssignSelect','Search projects');
// ---- Failed tests as tasks ----
// Task popup: the failed test case (same facts as the Test cases and Runs pages) and its failure.
// Code-problem task: laid out like a failed-test task.
//   "Scanner"     (like "Test case") — what the scanner found: the same labels as the findings popup.
//   "Scan result" (like "Failure")   — latest scan, times found, where, assigned, and a link back to the scan.
//   "AI"                             — the task written by the AI when the problem was accepted (AI · unverified
//                                     until someone clicks "✓ Mark as checked").
// The task itself is worked like any other task (status, progress, comments); the next scan checks the fix.
async function loadTaskCodeProblem(t){
 const box=$('taskFailureBox');if(!box)return;
 const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/tasks/'+encodeURIComponent(t.id));
 if(String(state.taskId)!==String(t.id)||!$('taskFailureBox'))return;
 const f=d.places[0]||{},meta=d.task.metadata||{},ai=meta.aiTask;
 const by=d.places.find(p=>p.decided_by_name);
 const places=d.places.map(p=>'<li>'+esc(p.file_path||'—')+(p.line?' <span class="tn-muted">: '+Number(p.line)+'</span>':'')+(p.installed_version&&p.package_name?' <span class="tn-muted">· '+esc(p.installed_version)+'</span>':'')+'</li>').join('');
 const versions=[...new Set(d.places.map(p=>p.installed_version).filter(Boolean))];
 let html='<div class="tn-task-section"><h3>Scanner</h3>'
  +'<div class="tn-task-case-title"><span class="tn-sev tn-sev-'+esc(String(f.severity||'').toLowerCase())+'">'+esc(titleCaseWord(f.severity))+'</span> '+esc(f.title||'')+'</div>'
  +'<div class="tn-task-grid"><span>Category</span><span>Code Intelligence</span>'
  +'<span>Type</span><span>'+esc(CAT_LABELS[f.category]||f.category||'—')+'</span>'
  +'<span>Severity</span><span>'+esc(titleCaseWord(f.severity)||'—')+'</span>'
  +'<span>Priority</span><span>'+(t.priority?priorityTag(t.priority):'—')+'</span>'
  +'<span>Package / fix</span><span>'+(f.package_name?esc(f.package_name+(versions.length?' '+versions.join(', '):''))+(f.fixed_version?' · fix: '+esc(f.fixed_version):''):'—')+'</span>'
  +'<span>'+(f.category==='ACCESSIBILITY'?'WCAG':'CWE / CVE')+'</span><span>'+esc([f.cwe,f.cve].filter(Boolean).join(' · ')||'—')+'</span>'
  +'<span>Accepted by</span><span>'+(by?esc(by.decided_by_name)+(by.decided_at?' · '+dateTime(by.decided_at):''):'—')+'</span></div>'
  +(f.message?'<details class="tn-task-steps"><summary>Scanner details</summary><p class="tn-code-scanner-text">'+esc(f.message)+'</p></details>':'')+'</div>';
 html+='<div class="tn-task-section"><h3>Scan result</h3><div class="tn-task-grid">'
  +'<span>Latest scan</span><span>'+(meta.scanNumber?'Scan #'+Number(meta.scanNumber):'—')+'</span>'
  +'<span>Times found</span><span>'+Number(d.task.failure_count||1)+'</span>'
  +'<span>Where</span><span><details class="tn-places"'+(d.places.length<=3?' open':'')+'><summary>Found in '+d.places.length+' place'+(d.places.length===1?'':'s')+'</summary><ul>'+places+'</ul></details></span>'
  +'<span>Assigned</span><span>'+esc([t.team_name||(state.tasks||[]).find(x=>x.id===t.id)?.team_name||'No team',ROLE_NAMES[t.assigned_role]||t.assigned_role].filter(Boolean).join(' · '))+(t.assigned_by_system?' <span class="tn-muted">(by system)</span>':'')+'</span></div>'
  +(meta.scanRunId?'<button type="button" class="btn btn-outline-secondary tn-btn mt-2" data-task-scan="'+esc(meta.scanRunId)+'">Scan results ↗</button>':'')+'</div>';
 // AI: the task written by the AI when the problem was accepted ("✓ Mark as checked" once someone agrees with it).
 html+='<div class="tn-task-section tn-code-todo"><h3>AI</h3>';
 if(ai){
  const risk=AI_RISK[ai.realRisk]||AI_RISK.POSSIBLE;
  const canCheck=['PROJECT_MANAGER','QA','DEVELOPER'].includes(d.role);
  html+='<div class="tn-code-todo-head">'+(ai.checkedAt?'<span class="tn-ai-badge is-checked">AI · checked by '+esc(ai.checkedByName||'a team member')+' · '+esc(dateTime(ai.checkedAt))+'</span>':'<span class="tn-ai-badge">AI · unverified</span>'+(canCheck?'<button type="button" class="btn btn-outline-success btn-sm tn-ai-check" data-code-ai-check="'+esc(t.id)+'">✓ Mark as checked</button>':''))+'</div>'
   +'<div class="tn-task-grid"><span>Problem</span><span>'+esc(ai.problem||'—')+'</span>'
   +'<span>Real risk?</span><span><span class="tn-ai-risk '+risk[1]+'">'+risk[0]+'</span> '+esc(ai.riskReason||'')+'</span>'
   +'<span>Suggested priority</span><span><span class="tn-sev tn-pri-'+esc(String(ai.suggestedPriority||'').toLowerCase())+'">'+esc(titleCaseWord(ai.suggestedPriority))+'</span></span></div>'
   +'<h4 class="tn-code-todo-k">Steps</h4><ol class="tn-code-steps">'+(ai.steps||[]).map(s=>'<li>'+esc(s)+'</li>').join('')+'</ol>'
   +(ai.fixCode?'<h4 class="tn-code-todo-k">Suggested code</h4><pre class="tn-ai-code fix">'+esc(ai.fixCode)+'</pre>':'')
   +'<div class="tn-muted small mt-2">Written by AI when accepted'+(ai.createdByName?' by '+esc(ai.createdByName):'')+(ai.createdAt?' · '+esc(dateTime(ai.createdAt)):'')+'</div>';
 }else{
  html+='<p class="tn-muted small mb-0">Not written by AI'+(d.aiEnabled?'':' (AI is not enabled on this server)')+'. Use the Package / fix and Scanner details above.</p>';
 }
 html+='</div>';
 box.innerHTML=html;
}
document.addEventListener('click',async e=>{
 // "Scan results ↗" in a code-problem task: open that scan's results (like "Evidence, reports and run history ↗").
 const sc=e.target.closest('[data-task-scan]');
 if(sc){const back=state.taskId;closeTask();scanReturnTask=back;try{await openScan(sc.dataset.taskScan);}catch(err){notice(err.message);}return;}
 // "✓ Mark as checked": someone read the AI text and agrees; the badge becomes "AI · checked by … · date".
 const ck=e.target.closest('[data-code-ai-check]');
 if(ck&&!ck.disabled){
  const id=ck.dataset.codeAiCheck;ck.disabled=true;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/code-intelligence/tasks/'+encodeURIComponent(id)+'/ai-check',{method:'POST',body:'{}'});notice('AI text marked as checked.','success');if(String(state.taskId)===String(id))await openTask(id);}
  catch(err){notice(err.message);ck.disabled=false;}
 }
});
async function loadTaskFailure(t){
 if(!$('taskFailureBox')||!t.session_id||!t.external_case_id)return;
 const d=await api('/api/work-items/'+encodeURIComponent(t.id)+'/failure');
 const box=$('taskFailureBox');if(!box||state.taskId!==t.id)return;
 const c=d.testCase,f=d.failure;let html='';
 if(c){
  const steps=c.steps.length?'<ol>'+c.steps.map(x=>'<li>'+stepText(x)+'</li>').join('')+'</ol>':'<p class="tn-muted">Not recorded</p>';
  const exp=c.expected.length?'<ul>'+c.expected.map(x=>'<li>'+esc(typeof x==='string'?x:JSON.stringify(x))+'</li>').join('')+'</ul>':'<p class="tn-muted">Not recorded</p>';
  html+='<div class="tn-task-section"><h3>Test case</h3>'
   +'<div class="tn-task-case-title"><span class="tn-case-id">'+esc(c.id)+'</span> '+esc(caseTitle(c.title))+'</div>'
   +'<div class="tn-task-grid"><span>Source</span><span>'+sourceTag(c.source)+'</span><span>Category</span><span>'+esc(catLabel(c.category))+'</span>'
   +'<span>Type</span><span>'+esc(c.type?titleCase(c.type):'—')+'</span><span>Priority</span><span>'+(c.priority?priorityTag(c.priority):'—')+'</span>'
   +'<span>Page</span><span>'+display(c.page)+'</span>'
   +'<span>Created</span><span>'+esc(c.createdBy||'Not recorded')+' · '+dateTime(c.createdAt)+'</span><span>Last updated</span><span>'+esc(c.updatedBy||c.createdBy||'Not recorded')+' · '+dateTime(c.updatedAt||c.createdAt)+'</span></div>'
   +'<details class="tn-task-steps"><summary>Steps ('+c.steps.length+') and expected results</summary><h4>Steps</h4>'+steps+'<h4>Passing criteria (expected result)</h4>'+exp+'</details></div>';
 }
 if(f){
  const runs=f.firstRun&&f.lastRun&&f.firstRun.id!==f.lastRun.id?' (first in Run #'+esc(f.firstRun.number)+', last in Run #'+esc(f.lastRun.number)+')':'';
  html+='<div class="tn-task-section tn-task-failure"><h3>Failure</h3><div class="tn-task-grid">'
   +'<span>Latest result</span><span>'+(f.latest?resultTag(f.latest.passed)+' <span class="tn-muted">Run #'+esc(f.latest.run)+'</span>':'—')+'</span>'
   +'<span>Last failed</span><span>'+(f.lastRun?'Run #'+esc(f.lastRun.number):'—')+(f.environment?' · '+esc(f.environment):'')+'</span>'
   +'<span>Times failed</span><span>'+Number(f.count||0)+runs+'</span>'
   +'<span>Error</span><span>'+(f.error?'<span title="'+esc(String(f.error).slice(0,600))+'">'+esc(failReason(f.error))+'</span>':'—')+'</span>'
   +'<span>AI reason</span><span>'+(f.ai?esc(f.aiReasonLabel||'—')+(f.ai.confidence!=null?' ('+Math.round(Number(f.ai.confidence)*(Number(f.ai.confidence)<=1?100:1))+'%)':'')+(f.ai.summary?'<div class="tn-muted">'+esc(f.ai.summary)+'</div>':''):'<span class="tn-muted">Not analysed yet</span>')+'</span>'
   +'<span>Assigned</span><span>'+esc([f.team||'No team',f.roleLabel].filter(Boolean).join(' · '))+(f.bySystem?' <span class="tn-muted">(by system)</span>':'')+'</span></div>'
   +(f.runId?'<button type="button" class="btn btn-outline-secondary tn-btn mt-2" data-task-case="'+esc(c?.id||t.external_case_id)+'" data-task-run="'+esc(f.runId)+'">Evidence, reports and run history ↗</button>':'')+'</div>';
 }
 box.innerHTML=html;
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-task-case]');if(!b)return;
 ['taskDrawer','taskShade'].forEach(x=>$(x)?.classList.add('tn-hidden-behind'));
 state.runId=b.dataset.taskRun;
 openCase(b.dataset.taskCase).then(()=>showCaseTab('History')).catch(err=>notice(err.message));
});
// One box at a time: a box hidden behind a newer one comes back when the newer one is closed.
$('caseViewer')?.addEventListener('close',()=>['taskDrawer','taskShade'].forEach(x=>$(x)?.classList.remove('tn-hidden-behind')));
$('shotViewer')?.addEventListener('close',()=>$('caseViewer')?.classList.remove('tn-hidden-behind'));
// A task chip inside the test case popup: close the popup so the task opens in front.
document.addEventListener('click',e=>{if(e.target.closest('.tn-task-chip')&&$('caseViewer')?.open)$('caseViewer').close();},true);
document.addEventListener('click',e=>{if(e.target.closest('#cancelTaskEdit'))$('closeTask')?.click();});
// Click "Activity history" to show or hide it.
document.addEventListener('click',e=>{const h=e.target.closest('#taskDrawer h3');if(!h||h.nextElementSibling?.id!=='drawerHistory')return;const d=$('taskDrawer');d.classList.toggle('tn-history-open');h.setAttribute('aria-expanded',String(d.classList.contains('tn-history-open')));});
// ✏ Edit: one Save for assignee, status, progress / time spent and the comment. Only what changed is sent.
document.addEventListener('click',async e=>{
 const btn=e.target.closest('#saveTaskEdit');if(!btn)return;
 const id=state.taskId,base='/api/work-items/'+encodeURIComponent(id);
 const assignee=$('taskAssignee'),status=$('taskStatusChange').value,progress=Number($('taskProgress').value),hours=Number($('taskAddHours').value||0),comment=$('taskEditComment').value.trim();
 if(hours<0||hours>24){notice('Add between 0 and 24 hours at a time.','warning');return;}
 const steps=[];
 const assigneeId=window.TNPick.value(assignee);if(assigneeId===null){notice('Choose the person from the list, or clear it.','warning');return;}
 if(assignee&&!assignee.disabled&&assigneeId!==btn.dataset.origAssignee)steps.push(()=>api(base+'/assign',{method:'PATCH',body:JSON.stringify({assignedTo:assigneeId||null})}));
 if(status!==btn.dataset.origStatus)steps.push(()=>api(base+'/status',{method:'PATCH',body:JSON.stringify({status,comment})}));
 if(progress!==Number(btn.dataset.origProgress)||hours>0)steps.push(()=>api(base+'/progress',{method:'PATCH',body:JSON.stringify({progress,addMinutes:Math.round(hours*60)})}));
 {const pick=inputId=>window.TNPick.value($(inputId));
  const parentId=pick('taskParentSearch'),storyId=pick('taskStorySearch');
  if(parentId===null){notice('Choose the parent task from the list, or leave it empty.','warning');return;}
  if(storyId===null){notice('Choose the story from the list, or leave it empty.','warning');return;}
  const links={};if($('taskParentSearch')&&!$('taskParentSearch').disabled&&parentId!==btn.dataset.origParent)links.parentId=parentId||null;
  {const st=$('taskStartDate')?.value||'',due=$('taskDueDate')?.value||'';if(st&&due&&due<st){notice('The start date cannot be after the due date.','warning');return;}
   if(st!==(btn.dataset.origStart||''))links.startAt=st?new Date(st+'T12:00:00').toISOString():null;if(due!==btn.dataset.origDue)links.dueAt=due?new Date(due+'T12:00:00').toISOString():null;}
  {const pts=($('taskPoints')?.value||'').trim();if(pts&&!/^(10|[1-9])$/.test(pts)){notice('Story points must be a whole number from 1 to 10.','warning');return;}if(pts!==btn.dataset.origPoints)links.storyPoints=pts?Number(pts):null;}if($('taskStorySearch')&&!$('taskStorySearch').disabled&&storyId!==btn.dataset.origStory)links.storyId=storyId||null;
  if(Object.keys(links).length)steps.push(()=>api(base+'/links',{method:'PATCH',body:JSON.stringify(links)}));}
 if(comment)steps.push(()=>api(base+'/comments',{method:'POST',body:JSON.stringify({comment})}));
 if(!steps.length){notice('Nothing changed.','warning');return;}
 btn.disabled=true;
 try{
  for(const step of steps)await step();
  notice('Task saved.','success');
  try{state.tasks=(await api('/api/projects/'+encodeURIComponent(requireProject())+'/work-items')).workItems||state.tasks;}catch{}
  renderTasks();await openTask(id);
 }catch(err){notice(err.message);btn.disabled=false;}
});

// Teams → Assign project: which failed tests this team handles on that project (when a project has several teams).
const HANDLE_OPTIONS=[['','All'],['FUNCTIONAL','Functional'],['UI','UI'],['API','API'],['SECURITY','Security'],['ACCESSIBILITY','Accessibility'],['PERFORMANCE','Performance'],['INTEGRATION','Integration']];
document.addEventListener('change',async e=>{
 const s=e.target.closest('[data-handles-project]');if(!s)return;
 const t=detailTeam();if(!t)return;
 try{
  await api('/api/company-teams/'+encodeURIComponent(t.id)+'/projects/'+encodeURIComponent(s.dataset.handlesProject)+'/handles',{method:'PATCH',body:JSON.stringify({handles:s.value?[s.value]:[]})});
  const p=t.projects.find(x=>String(x.id)===String(s.dataset.handlesProject));if(p)p.handles=s.value?[s.value]:[];
  notice(t.name+' now handles '+(s.value?catLabel(s.value)+' failed tests':'all failed tests')+' on this project.','success');
 }catch(err){notice(err.message);}
});
// ---- M9 Security report (requirement 7): one page with every security test's latest result, open problems, findings, tasks and limits ----
let secReportData=null;
// Open code scan findings of the security checks only (Code quality and Accessibility are not counted).
function secCodeStats(r){
 const rows=r?.codeScans?.security||[],sev={CRITICAL:0,HIGH:0,MEDIUM:0,LOW:0},cats=new Map();
 rows.forEach(x=>{sev[x.severity]=(sev[x.severity]||0)+x.n;cats.set(x.category,(cats.get(x.category)||0)+x.n);});
 const total=rows.reduce((a,x)=>a+x.n,0);
 return {total,sev,cats:[...cats].sort((a,b)=>b[1]-a[1]),worst:['CRITICAL','HIGH','MEDIUM','LOW'].find(k=>sev[k])||''};
}
function secReportHtml(r){
 const t=r.tests,P=r.problems,tk=r.tasks,pv=r.passive,PV=r.passiveOpen||[];
 const sevChip=s=>{const k=String(s||'HIGH').toLowerCase();return '<span class="tn-sev tn-sev-'+esc(k)+'">'+esc(k.charAt(0).toUpperCase()+k.slice(1))+'</span>';};
 const SEV={CRITICAL:['Critical','crit'],HIGH:['High','high'],MEDIUM:['Medium','med'],LOW:['Low','low']};
 const badge=(text,cls)=>'<span class="tn-rpt-badge '+cls+'">'+esc(text)+'</span>';
 const sec=(n,title,body,note='')=>'<section class="tn-rpt-sec"><h3><span class="tn-rpt-no">'+n+'</span>'+title+'</h3>'+(note?'<p class="tn-rpt-note">'+note+'</p>':'')+body+'</section>';
 const sub=(title,body)=>'<div class="tn-rpt-sub"><h4>'+title+'</h4>'+body+'</div>';
 const table=(head,rows,empty)=>'<table class="tn-rpt-table"><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.join(''):'<tr><td colspan="'+head.length+'" class="tn-rpt-empty">'+esc(empty)+'</td></tr>')+'</tbody></table>';
 const plural=(n,w)=>n+' '+w+(n===1?'':'s');
 // Status colours (reserved): passed = good, problem = critical, setup = warning; always with a text label / legend.
 const ST=[['passed','Passed','ok'],['failed','With problems','bad'],['setup','Setup needed','warn']];
 const legend='<div class="tn-chart-legend">'+ST.map(s=>'<span><i class="'+s[2]+'"></i>'+s[1]+'</span>').join('')+'</div>';
 const stack=(o,total,label)=>'<div class="tn-chart-stack" role="img" aria-label="'+esc(label+': '+ST.map(s=>(o[s[0]]||0)+' '+s[1].toLowerCase()).join(', '))+'">'+ST.filter(s=>o[s[0]]).map(s=>'<i class="'+s[2]+'" style="flex:'+o[s[0]]+'" title="'+esc(label+' · '+s[1]+': '+o[s[0]]+' of '+total)+'">'+(o[s[0]]/Math.max(total,1)>=0.12?o[s[0]]:'')+'</i>').join('')+'</div>';
 // Overall result (no AI): based on the proven problems only
 const worst=P.some(p=>p.severity==='CRITICAL')?'CRITICAL':P.length?'HIGH':'';
 const pvWorst=['CRITICAL','HIGH','MEDIUM','LOW'].find(s=>PV.some(x=>x.severity===s));
 const CSS=secCodeStats(r),CODE_CAT={SAST:'Code (SAST)',SCA:'Dependencies (SCA)',SECRETS:'Secrets',CONTAINER:'Containers',IAC:'Infrastructure (IaC)',AI_REVIEW:'AI code review'};
 const otherWorst=['CRITICAL','HIGH','MEDIUM','LOW'].find(k=>k===pvWorst||k===CSS.worst);
 const overall=!t.total&&!PV.length&&!CSS.total?['Not tested','none']:P.length?[(SEV[worst]||SEV.HIGH)[0]+' risk','high']:otherWorst?[(SEV[otherWorst]||SEV.MEDIUM)[0]+' risk',(SEV[otherWorst]||SEV.MEDIUM)[1]]:t.setup?['Incomplete','none']:['No problems found','pass'];
 const envs=[...new Set(P.map(p=>p.environment).filter(Boolean))],areas=[...new Set(P.map(p=>p.group))];
 // One short summary: test cases run (passed / with problems / setup needed), proven problems, passive findings.
 const summaryText=(!t.total&&!PV.length?'No security test case has run yet.'
  :(t.total?plural(t.total,'security test case')+' run: '+t.passed+' passed, '+t.failed+' found problems'+(t.setup?', '+t.setup+' setup needed':'')+'. ':'')
   +(P.length?(n=>n+' different problem'+(n===1?'':'s')+' proven')(new Set(P.map(p=>p.scenario)).size)+' in '+esc(areas.join(', '))+', each with a developer task.':t.total?'No proven problems.':'')
   +(PV.length?' '+plural(new Set(PV.map(x=>x.kind)).size,'passive finding')+' ('+esc([...new Set(PV.map(x=>x.type.toLowerCase()))].join(', '))+').':''))
   +(CSS.total?' '+plural(CSS.total,'open code scan finding')+' ('+esc(['CRITICAL','HIGH','MEDIUM','LOW'].filter(k=>CSS.sev[k]).map(k=>CSS.sev[k]+' '+SEV[k][0].toLowerCase()).join(', '))+').':'');
 const kpi=(n,l,cls='')=>'<div class="tn-rpt-kpi '+cls+'"><b>'+n+'</b><span>'+esc(l)+'</span></div>';
 const s1='<div class="tn-rpt-exec"><div class="tn-rpt-overall"><span>Overall result</span>'+badge(overall[0],overall[1])+'</div><p>'+summaryText+'</p></div>'
  +'<div class="tn-rpt-kpis">'+kpi(t.total,'Security test cases')+kpi(t.passed,'Passed','ok')+kpi(t.failed,'With problems','bad')+kpi(t.setup,'Setup needed','setup')+kpi(new Set(P.map(p=>p.scenario)).size,'Active findings','bad')+kpi(new Set(PV.map(x=>x.kind)).size,'Passive findings','warn')+kpi(CSS.total,'Code scan findings','bad')+'</div>'
  +'<div class="tn-rpt-ai" id="secReportAi"><button type="button" class="btn btn-sm btn-outline-primary" data-sec-report-ai>Write summary with AI</button></div>';
 // 2. Statistics: overall bar, by area, OWASP, trend (each with its numbers as a table or labels)
 const pct=n=>t.total?Math.round(n*100/t.total)+'%':'0%';
 const breakdown='<table class="tn-rpt-table tn-rpt-mini"><tbody>'+ST.map(s=>'<tr><td><i class="tn-dot '+s[2]+'"></i>'+s[1]+'</td><td class="num">'+(t[s[0]]||0)+'</td><td class="num tn-muted">'+pct(t[s[0]]||0)+'</td></tr>').join('')+'<tr class="tot"><td>Total</td><td class="num">'+t.total+'</td><td class="num tn-muted">100%</td></tr></tbody></table>';
 const overallBar=t.total?stack(t,t.total,'All security test cases')+breakdown:'<p class="tn-rpt-empty">No results yet.</p>';
 const areaChart=r.byGroup.length?'<div class="tn-chart-rows">'+r.byGroup.map(g=>'<div class="tn-chart-row"><span class="tn-chart-label">'+esc(g.group)+'</span>'+stack(g,g.total,g.group)+'<span class="tn-chart-val">'+g.total+'</span></div>').join('')+'</div>'+legend:'';
 const areaTable=table(['Area','Test cases','Passed','With problems','Setup needed','Status'],r.byGroup.map(g=>'<tr><td>'+esc(g.group)+'</td><td class="num">'+g.total+'</td><td class="num">'+g.passed+'</td><td class="num">'+g.failed+'</td><td class="num">'+(g.setup||0)+'</td><td>'+(g.failed?badge('Problems','high'):g.setup&&!g.passed?badge('Setup needed','none'):badge('Passed','pass'))+'</td></tr>'),'No security test case has run yet.');
 const maxO=Math.max(1,...r.byOwasp.map(o=>o.failed));
 const owaspChart=r.byOwasp.length?'<div class="tn-chart-rows">'+r.byOwasp.map(o=>'<div class="tn-chart-row"><span class="tn-chart-label">'+esc(owaspText(o.owasp)||o.owasp)+'</span><div class="tn-chart-track"><i class="one" style="width:'+(o.failed*100/maxO).toFixed(1)+'%" title="'+esc((owaspText(o.owasp)||o.owasp)+': '+o.failed+' · '+o.scenarios.join(', '))+'"></i></div><span class="tn-chart-val">'+o.failed+'</span></div>').join('')+'</div><p class="tn-rpt-note mt-2">Tests that found them: '+r.byOwasp.map(o=>'<strong>'+esc(String(o.owasp).split(' ')[0])+'</strong> '+esc(o.scenarios.join(', '))).join(' · ')+'</p>':'<p class="tn-rpt-empty">No OWASP category has a problem.</p>';
 const tr=r.trend||[],maxT=Math.max(1,...tr.map(d=>d.passed+d.failed+d.setup));
 const trendChart=tr.length?'<div class="tn-chart-cols">'+tr.map(d=>{const tot=d.passed+d.failed+d.setup,day=new Date(d.day+'T00:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});return '<div class="tn-chart-col"><span class="tn-chart-val">'+tot+'</span><div class="tn-chart-colbar" style="height:'+(tot*100/maxT).toFixed(1)+'%">'+[['setup','warn','Setup needed'],['failed','bad','With problems'],['passed','ok','Passed']].filter(s=>d[s[0]]).map(s=>'<i class="'+s[1]+'" style="flex:'+d[s[0]]+'" title="'+esc(day+' · '+s[2]+': '+d[s[0]])+'"></i>').join('')+'</div><span class="tn-chart-x">'+esc(day)+'</span></div>';}).join('')+'</div>'+legend+'<p class="tn-rpt-note mt-2">Security test case runs per day (last '+plural(tr.length,'day')+' with runs).</p>':'<p class="tn-rpt-empty">No runs yet.</p>';
 const types=[...PV.reduce((m,x)=>m.set(x.type,(m.get(x.type)||0)+1),new Map())],maxP=Math.max(1,...types.map(x=>x[1]));
 const passiveChart=types.length?'<div class="tn-chart-rows">'+types.map(([k,n])=>'<div class="tn-chart-row"><span class="tn-chart-label">'+esc(k)+'</span><div class="tn-chart-track"><i class="one" style="width:'+(n*100/maxP).toFixed(1)+'%" title="'+esc(k+': '+n)+'"></i></div><span class="tn-chart-val">'+n+'</span></div>').join('')+'</div>':'<p class="tn-rpt-empty">No open passive finding.</p>';
 const barRows=(list,label)=>{const m=Math.max(1,...list.map(x=>x[1]));return '<div class="tn-chart-rows">'+list.map(([k,n])=>'<div class="tn-chart-row"><span class="tn-chart-label">'+esc(k)+'</span><div class="tn-chart-track"><i class="one" style="width:'+(n*100/m).toFixed(1)+'%" title="'+esc(label+' · '+k+': '+n)+'"></i></div><span class="tn-chart-val">'+n+'</span></div>').join('')+'</div>';};
 const codeType=CSS.total?barRows(CSS.cats.map(([c,n])=>[CODE_CAT[c]||c,n]),'Code scan findings'):'<p class="tn-rpt-empty">No open code scan finding.</p>';
 const codeSev=CSS.total?'<table class="tn-rpt-table tn-rpt-mini"><tbody>'+['CRITICAL','HIGH','MEDIUM','LOW'].map(k=>'<tr><td>'+sevChip(k)+'</td><td class="num">'+CSS.sev[k]+'</td></tr>').join('')+'<tr class="tot"><td>Total</td><td class="num">'+CSS.total+'</td></tr></tbody></table>':'<p class="tn-rpt-empty">No open code scan finding.</p>';
 const s2='<div class="tn-rpt-grid2">'+sub('All test cases',overallBar)+sub('Runs over time',trendChart)+'</div>'+sub('Results by area',areaChart+areaTable)+'<div class="tn-rpt-grid2">'+sub('Active findings by OWASP Top 10',owaspChart)+sub('Passive findings by type',passiveChart)+'</div>'+'<div class="tn-rpt-grid2">'+sub('Code scan findings by type',codeType)+sub('Code scan findings by severity',codeSev)+'</div>';
 // 3. Findings summary table, 4. details. Findings are GROUPED by issue (one per test / check) with their affected
 // locations, so 100 addresses with the same problem are one finding, not 100 rows.
 const pvTitle=x=>{try{return passiveText(x)[0];}catch(e){return x.kind;}},pvFix=x=>{try{return passiveText(x)[2];}catch(e){return '';}},pvCwe=x=>{try{return passiveText(x)[1];}catch(e){return '';}};
 const RANK=['CRITICAL','HIGH','MEDIUM','LOW'],worse=(a,b)=>RANK.indexOf(a)<=RANK.indexOf(b)?a:b;
 const groupBy=(list,key)=>[...list.reduce((m,x)=>{const k=key(x);const g=m.get(k)||{items:[]};g.items.push(x);m.set(k,g);return m;},new Map()).values()];
 const GA=groupBy(P,p=>p.scenario).map(g=>({...g.items[0],items:g.items,severity:g.items.reduce((s,x)=>worse(x.severity||'HIGH',s),'LOW')})).sort((a,b)=>RANK.indexOf(a.severity)-RANK.indexOf(b.severity));
 const GP=groupBy(PV,x=>x.kind).map(g=>({...g.items[0],items:g.items,severity:g.items.reduce((s,x)=>worse(x.severity||'MEDIUM',s),'LOW')})).sort((a,b)=>RANK.indexOf(a.severity)-RANK.indexOf(b.severity));
 const GC=groupBy(r.codeScans?.list||[],x=>x.category+'|'+x.rule_id+'|'+x.title).map(g=>({...g.items[0],items:g.items,severity:g.items.reduce((s,x)=>worse(x.severity||'LOW',s),'LOW')})).sort((a,b)=>RANK.indexOf(a.severity)-RANK.indexOf(b.severity));
 const codeWhere=x=>x.file_path?x.file_path+(x.line?':'+x.line:''):x.package_name?x.package_name+(x.installed_version?' '+x.installed_version:''):x.repo;
 const id=(p,i)=>p+'-'+String(i+1).padStart(2,'0');
 const where=g=>'<code>'+esc(g.items[0].target)+'</code>'+(g.items.length>1?' <span class="tn-rpt-note">+ '+(g.items.length-1)+' more</span>':'');
 const sumRows=GA.map((g,i)=>'<tr data-src="A"><td class="num"><a href="#tn-f'+(i+1)+'" class="tn-rpt-fid">'+id('A',i)+'</a></td><td>'+esc(g.title)+'<div class="tn-rpt-note mb-0">'+esc(g.scenario)+'</div></td><td>'+sevChip(g.severity)+'</td><td>Active test</td><td>'+esc(g.group)+'</td><td class="num">'+g.items.length+'</td><td>'+where(g)+'</td></tr>')
  .concat(GP.map((g,i)=>'<tr data-src="P"><td class="num"><a href="#tn-p'+(i+1)+'" class="tn-rpt-fid">'+id('P',i)+'</a></td><td>'+esc(pvTitle(g))+'</td><td>'+sevChip(g.severity)+'</td><td>Passive check</td><td>'+esc(g.type)+'</td><td class="num">'+g.items.length+'</td><td>'+where(g)+'</td></tr>'))
  .concat(GC.map((g,i)=>'<tr data-src="C"><td class="num"><a href="#tn-c'+(i+1)+'" class="tn-rpt-fid">'+id('C',i)+'</a></td><td>'+esc(g.title)+'<div class="tn-rpt-note mb-0">'+esc(g.repo)+'</div></td><td>'+sevChip(g.severity)+'</td><td>Code scan</td><td>'+esc(CODE_CAT[g.category]||g.category)+'</td><td class="num">'+g.items.length+'</td><td><code>'+esc(codeWhere(g.items[0]))+'</code>'+(g.items.length>1?' <span class="tn-rpt-note">+ '+(g.items.length-1)+' more</span>':'')+'</td></tr>'));
 const s3='<div class="tn-card tn-rpt-tablecard"><div class="tn-scroll"><table class="table tn-table"><thead><tr><th>ID</th><th>Finding</th><th>Severity</th><th>Source</th><th>Area</th><th>Locations</th><th>Example location</th></tr></thead><tbody id="secRptRows">'+(sumRows.length?sumRows.join(''):'<tr><td colspan="7" class="tn-empty">No open finding.</td></tr>')+'</tbody></table></div></div>';
 // Affected locations: all of them in the report; on screen the first 5, the rest folded
 const locList=(items,row)=>{const rows=items.map(row),first=rows.slice(0,5).join(''),rest=rows.slice(5).join('');return '<ol class="tn-rpt-locs">'+first+'</ol>'+(rest?'<details class="tn-rpt-more"><summary>Show '+(items.length-5)+' more location'+(items.length-5===1?'':'s')+'</summary><ol class="tn-rpt-locs" start="6">'+rest+'</ol></details>':'');};
 const meta=parts=>'<p class="tn-rpt-fmeta">'+parts.filter(Boolean).map(esc).join(' · ')+'</p>';
 const fixBox=t=>t?'<div class="tn-rpt-fix"><strong>How to fix</strong><span>'+esc(t)+'</span></div>':'';
 const s4=GA.map((g,i)=>'<article class="tn-rpt-finding" data-src="A" id="tn-f'+(i+1)+'"><header><span class="tn-rpt-fid">'+id('A',i)+'</span><h4>'+esc(g.title)+'</h4>'+sevChip(g.severity)+'<button type="button" class="btn btn-link btn-sm p-0 tn-rpt-ai-link" data-sec-explain="'+esc(g.runId)+'|'+esc(g.caseId)+'">✨ Explain with AI</button></header>'
  +'<div class="tn-rpt-fbody">'+meta([g.scenario,g.group,owaspText(g.owasp),g.cwe,g.items.length+' location'+(g.items.length===1?'':'s')])
  +locList(g.items,x=>'<li><div class="tn-rpt-loc"><div class="tn-rpt-loc-main"><code>'+esc(x.target)+'</code><div class="tn-rpt-ev">'+esc(x.message)+'</div></div><div class="tn-rpt-loc-when">'+esc(x.caseId)+' · <button type="button" class="btn btn-link p-0 tn-rpt-link" data-sec-finding-run="'+esc(x.runId)+'">Run #'+esc(x.runNumber)+'</button><br>'+esc(dateTime(x.at))+'</div></div></li>')
  +fixBox(g.fix)+'</div></article>').join('');
 const s4p=GP.map((g,i)=>'<article class="tn-rpt-finding passive" data-src="P" id="tn-p'+(i+1)+'"><header><span class="tn-rpt-fid">'+id('P',i)+'</span><h4>'+esc(pvTitle(g))+'</h4>'+sevChip(g.severity)+'</header>'
  +'<div class="tn-rpt-fbody">'+meta(['Passive check',g.type,passiveOwasp(g),pvCwe(g),g.items.length+' location'+(g.items.length===1?'':'s')])
  +locList(g.items,x=>'<li><div class="tn-rpt-loc"><div class="tn-rpt-loc-main"><code>'+esc(x.target)+'</code><div class="tn-rpt-ev">'+esc(x.request?'The website sent this in a '+(x.method||'')+' request while the normal tests ran'+(x.name?' ('+x.name+'; only the name is recorded)':'')+'.':'Seen in the responses of this website while the normal tests ran (nothing was attacked).')+'</div></div><div class="tn-rpt-loc-when">'+(x.caseId?esc(x.caseId)+' · ':'')+(x.runId?'<button type="button" class="btn btn-link p-0 tn-rpt-link" data-sec-finding-run="'+esc(x.runId)+'">Run #'+esc(x.runNumber)+'</button>':'Run #'+esc(x.runNumber||'—'))+'<br>'+esc(dateTime(x.lastSeenAt))+'</div></div></li>')
  +fixBox(pvFix(g))+'</div></article>').join('');
 const s4c=GC.map((g,i)=>'<article class="tn-rpt-finding" data-src="C" id="tn-c'+(i+1)+'"><header><span class="tn-rpt-fid">'+id('C',i)+'</span><h4>'+esc(g.title)+'</h4>'+sevChip(g.severity)+'</header>'
  +'<div class="tn-rpt-fbody">'+meta(['Code scan',CODE_CAT[g.category]||g.category,g.rule_id,g.cwe,g.cve,g.repo,g.items.length+' location'+(g.items.length===1?'':'s')])
  +locList(g.items,x=>'<li><div class="tn-rpt-loc"><div class="tn-rpt-loc-main"><code>'+esc(codeWhere(x))+'</code>'+(x.message?'<div class="tn-rpt-ev">'+esc(x.message)+'</div>':'')+'</div><div class="tn-rpt-loc-when">'+esc(x.repo)+(x.scan_number?' · Scan #'+esc(x.scan_number):'')+'<br>'+esc(x.at?dateTime(x.at):'')+'</div></div></li>')
  +fixBox(g.fixed_version?'Update '+(g.package_name||'the package')+' to version '+g.fixed_version+' or later.':'')+'</div></article>').join('');
 // 5. Remediation status
 const s5=table(['Item','Open','Fixed / done','Other'],[
  pv?'<tr><td>Passive findings (headers, cookies, data in requests)</td><td class="num">'+pv.open+'</td><td class="num">'+pv.fixed+'</td><td>'+pv.accepted+' accepted · '+pv.rejected+' rejected</td></tr>':'',
  '<tr><td>Developer tasks for security problems</td><td class="num">'+tk.open+'</td><td class="num">'+tk.done+'</td><td>'+tk.readyForRetest+' ready for retest</td></tr>',
  '<tr><td>"Setup needed" tasks for QA</td><td class="num">'+tk.setupOpen+'</td><td class="num">—</td><td>—</td></tr>'].filter(Boolean),'');
 // 6. Regression status and repeated findings (requirement 3.11 / 7): every address that ever had a proven problem
 const RG=r.regression||[],rgCount=k=>RG.filter(x=>x.status===k).length;
 const RGS={FIXED:['Fixed (re-tested)','pass'],CAME_BACK:['Came back','high'],OPEN:['Still open','high']};
 const rgRows=RG.map(x=>'<tr><td><span class="tn-case-id">'+esc(x.scenario)+'</span></td><td>'+urlCell(x.target,'code')+'</td><td><span class="tn-rpt-badge '+RGS[x.status][1]+'">'+esc(RGS[x.status][0])+'</span></td><td>Run #'+esc(x.foundRun)+'</td><td>'+(x.fixedRun?'Run #'+esc(x.fixedRun):'—')+'</td><td><button type="button" class="btn btn-link p-0 tn-rpt-link" data-sec-finding-run="'+esc(x.lastRunId)+'">Run #'+esc(x.lastRun)+'</button> · '+esc(dateTime(x.lastAt))+'</td></tr>');
 const s6='<div class="tn-rpt-kpis tn-rpt-kpis3">'+kpi(rgCount('FIXED'),'Fixed and re-tested','ok')+kpi(rgCount('CAME_BACK'),'Came back after a fix','bad')+kpi(rgCount('OPEN'),'Still open','bad')+'</div>'
  +(RG.length?'<div class="tn-card tn-rpt-tablecard"><div class="tn-scroll"><table class="table tn-table"><thead><tr><th>Test</th><th>Location</th><th>Status</th><th>Found in</th><th>First fixed in</th><th>Last run</th></tr></thead><tbody id="secRegRows">'+rgRows.join('')+'</tbody></table></div></div>':'<p class="tn-rpt-empty">No proven problem yet, so nothing to re-test.</p>');
 // 7. Code scans (requirement 7): open findings by repository, by type, and which scan checks ran (coverage)
 const CS=r.codeScans||{repos:[],byCategory:[],coverage:[]};
 const CAT={SAST:'Code (SAST)',SCA:'Dependencies (SCA)',SECRETS:'Secrets',CONTAINER:'Containers',IAC:'Infrastructure (IaC)',QUALITY:'Code quality',AI_REVIEW:'AI code review',ACCESSIBILITY:'Accessibility'};
 const JOB={COMPLETED:['Ran','pass'],FAILED:['Failed','high'],SKIPPED:['Skipped','none'],NOT_AVAILABLE:['Not available','none'],RUNNING:['Running','none'],QUEUED:['Waiting','none']};
 const s7=!CS.repos.length?'<p class="tn-rpt-empty">No code scan in this project yet. Run one on the Code scans tab to see the code findings here.</p>'
  :'<div class="tn-rpt-sub"><h4>Open findings by repository</h4>'+table(['Repository','Open','Critical','High','Medium','Low','Fixed','Came back','False positive'],CS.repos.map(x=>'<tr><td><strong>'+esc(x.repo)+'</strong></td><td class="num">'+x.open+'</td><td class="num">'+(x.critical?'<span class="tn-sev tn-sev-critical">'+x.critical+'</span>':'0')+'</td><td class="num">'+(x.high?'<span class="tn-sev tn-sev-high">'+x.high+'</span>':'0')+'</td><td class="num">'+(x.medium?'<span class="tn-sev tn-sev-medium">'+x.medium+'</span>':'0')+'</td><td class="num">'+(x.low?'<span class="tn-sev tn-sev-low">'+x.low+'</span>':'0')+'</td><td class="num">'+x.fixed+'</td><td class="num">'+x.reopened+'</td><td class="num">'+x.false_positive+'</td></tr>'),'')+'</div>'
  +'<div class="tn-rpt-sub"><h4>Open findings by type</h4><p class="tn-rpt-cats">'+CS.byCategory.map(c=>'<span><b>'+c.open+'</b> '+esc(CAT[c.category]||c.category)+'</span>').join('')+'</p></div>'
  +'<div class="tn-rpt-sub"><h4>Scan coverage (latest scan of each repository)</h4>'+table(['Repository','Check','Result','Findings','Note'],CS.coverage.map(c=>{const j=JOB[c.status]||[c.status,'none'];return '<tr><td>'+esc(c.repo)+'</td><td>'+esc(CAT[c.category]||c.category)+'</td><td><span class="tn-rpt-badge '+j[1]+'">'+esc(j[0])+'</span></td><td class="num">'+(c.findings_count??'—')+'</td><td class="tn-rpt-note mb-0">'+esc(c.error||(c.completed_at?'Scan #'+c.scan_number+' · '+dateTime(c.completed_at):''))+'</td></tr>';}),'')+'</div>';
 return '<div class="tn-rpt">'
  +sec(1,'Summary',s1)
  +sec(2,'Statistics',s2)
  +sec(3,'Findings summary <span class="tn-rpt-count">'+(GA.length+GP.length+GC.length)+'</span>',s3,'A = active: proven by a security test · P = passive: seen during normal test runs · C = code scan: found in the code (Code scans tab)')
  +(GA.length||GP.length||GC.length?sec(4,'Finding details','<p class="tn-rpt-note" id="secRptDetailsNote"></p>'+s4+s4p+s4c):'')
  +sec(GA.length||GP.length||GC.length?5:4,'Remediation status',s5)
  +sec(GA.length||GP.length||GC.length?6:5,'Regression status and repeated findings',s6,'Every address where a security test ever proved a problem: fixed and re-tested, came back after a fix, or still open.')
  +sec(GA.length||GP.length||GC.length?7:6,'Code scans',s7,'Findings of the code scans (Code scans tab): by repository, by type, and which checks ran.')
  +'<div class="tn-rpt-scope"><strong>Scope.</strong> Security test cases'+(r.byGroup.length?' ('+esc(r.byGroup.map(g=>g.group).join(', '))+')':'')+' and the passive checks of the normal test runs. <details><summary>Not covered</summary>'+esc(r.notCovered.join(' · '))+'.</details></div>'
  +'</div>';
}
async function openSecReport(){
 $('secReportBody').innerHTML='<p class="tn-muted">Loading the report…</p>';
 try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/report');secReportData=d.report;$('secReportBody').innerHTML=secReportHtml(d.report);window.TNTableControls?.init();secRptSyncDetails();
  // Finding details follow the summary table: only the findings shown there (search, column filter, page).
  const rows=$('secRptRows');if(rows)new MutationObserver(secRptSyncDetails).observe(rows,{subtree:true,attributes:true,attributeFilter:['hidden']});$('secReportProject').textContent='Security status of this project.';
  const envs=[...new Set((d.report.problems||[]).map(p=>p.environment).filter(Boolean))];
  const rp=d.report,P=rp.problems||[],PV=rp.passiveOpen||[];
  const CSS=secCodeStats(rp),cw={CRITICAL:['Critical risk','crit'],HIGH:['High risk','high'],MEDIUM:['Medium risk','med'],LOW:['Low risk','low']};
  const overall=!rp.tests.total&&!PV.length&&!CSS.total?['Not tested','none']:P.length?['High risk','high']:PV.some(x=>x.severity==='HIGH')?['High risk','high']:CSS.worst==='CRITICAL'||CSS.worst==='HIGH'?cw[CSS.worst]:PV.length?['Medium risk','med']:CSS.worst?cw[CSS.worst]:rp.tests.setup?['Incomplete','none']:['No problems found','pass'];
  const pj=state.context?.project||{};
  $('secReportInfo').innerHTML='<tr><td><strong>'+esc(pj.name||'Project')+'</strong></td><td>'+esc(pj.reference_no||'—')+'</td><td>'+esc(envs.join(', ')||'—')+'</td><td>'+esc(dateTime(rp.generatedAt))+'</td><td>'+esc(rp.lastRunAt?dateTime(rp.lastRunAt):'—')+'</td><td><span class="tn-rpt-badge '+overall[1]+'">'+esc(overall[0])+'</span></td><td><span class="tn-icon-actions">'+actionIcon('download','data-sec-report-print','Download report (PDF)')+'</span></td></tr>';
}catch(err){$('secReportBody').innerHTML='<p class="text-danger">'+esc(err.message)+'</p>';}
}

function secRptSyncDetails(){
 const rows=[...document.querySelectorAll('#secRptRows tr[data-src]')];if(!rows.length)return;
 const shown=new Set(rows.filter(r=>!r.hidden).map(r=>(r.querySelector('a.tn-rpt-fid')?.getAttribute('href')||'').slice(1)));
 let n=0;for(const a of document.querySelectorAll('#secReportBody article.tn-rpt-finding')){a.hidden=!shown.has(a.id);if(!a.hidden)n++;}
 const note=$('secRptDetailsNote');if(note)note.textContent=n<rows.length?'Showing the '+n+' finding'+(n===1?'':'s')+' shown in the Findings summary above. Change its search or page to see others; the download has all of them.':'';
}
function printSecReport(){
 const win=window.open('','_blank');if(!win){notice('Allow pop-ups to print the report.');return;}
 // Same stylesheet the page uses (with its version), so the printout looks exactly like the screen.
 const css=[...document.querySelectorAll('link[rel="stylesheet"]')].map(l=>'<link rel="stylesheet" href="'+esc(l.href)+'">').join('');
 const title='Security report · '+(state.context?.project?.name||'Project');
 const info=document.querySelector('.tn-rpt-infotable').cloneNode(true);info.querySelectorAll('tr').forEach(r=>r.lastElementChild?.remove());const head='<div class="tn-card tn-rpt-head2" style="margin-bottom:16px"><div class="tn-card-head"><div><h2>Security report</h2></div></div>'+info.outerHTML+'</div>';
 win.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+esc(title)+'</title>'+css+'<style>body{background:#fff;margin:24px;font-family:Segoe UI,Arial,sans-serif;color:#0f172a}button,.tn-rpt-ai{display:none!important}details>*{display:block}details summary{display:none}.tn-rpt-head{margin-bottom:16px}.tn-rpt-finding,.tn-rpt-sub{break-inside:avoid}.tn-rpt-infotable{width:100%!important;table-layout:fixed}.tn-rpt-infotable th,.tn-rpt-infotable td{white-space:normal!important;min-width:0!important;overflow-wrap:anywhere;font-size:12px;padding:6px 8px!important;vertical-align:top;text-align:left!important}@page{size:A4;margin:12mm}@media print{body{margin:0}}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body><div class="tn-rep-page">'+head+(()=>{const c=$('secReportBody').cloneNode(true);c.querySelectorAll('[data-src]').forEach(x=>x.hidden=false);c.querySelectorAll('.tn-rpt-filter,.tn-rpt-pager,.tn-table-filters,.tn-table-footer,#secRptDetailsNote').forEach(x=>x.remove());c.querySelectorAll('details').forEach(x=>x.open=true);return c.innerHTML;})()+'</div></body></html>');
 win.document.close();win.focus();setTimeout(()=>win.print(),600);
}
document.addEventListener('click',async e=>{
 const t=e.target;
 if(t.closest('#secReportOpen')){show('secreport');return;}
 if(t.closest('[data-close-sec-report]')){show('security');return;}
 if(t.closest('[data-sec-report-print]')){printSecReport();return;}
 // Explain with AI: only when asked; the answer is saved on the test result (never asked twice).
 const ex=t.closest('[data-sec-explain]');
 if(ex){
  const [runId,caseId]=ex.dataset.secExplain.split('|'),row=ex.closest('.tn-rpt-finding');ex.disabled=true;ex.textContent='Explaining…';
  try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/explain',{method:'POST',body:JSON.stringify({runId,caseId})});
   const tr=document.createElement('div');
   tr.innerHTML='<div class="tn-explain"><strong>AI explanation</strong> <span class="tn-muted small">(suggestion only'+(d.saved?' · saved earlier':'')+')</span><p class="mb-1"><strong>Cause:</strong> '+esc(d.cause)+'</p><p class="mb-1"><strong>Risk:</strong> '+esc(d.risk)+'</p><ol class="mb-1">'+(d.fix||[]).map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol><p class="mb-0 tn-muted small">'+esc(d.retest)+'</p></div>';
   (row.querySelector('.tn-rpt-fbody')||row).append(tr);ex.remove();}
  catch(err){ex.disabled=false;ex.textContent='✨ Explain with AI';notice(err.message);}
  return;
 }
 const ai=t.closest('[data-sec-report-ai]');
 if(ai){
  ai.disabled=true;ai.textContent='Writing summary…';
  try{const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/security/report/ai',{method:'POST',body:'{}'});
   $('secReportAi').innerHTML='<div class="tn-rpt-ai-head"><strong>AI summary</strong></div><p>'+esc(d.summary)+'</p>'+(d.actions?.length?'<div class="tn-rpt-ai-sub">What to fix first</div><ol>'+d.actions.map(a=>'<li>'+esc(a)+'</li>').join('')+'</ol>':'');}
  catch(err){ai.disabled=false;ai.textContent='Write summary with AI';notice(err.message);}
  return;
 }
});
// ── Jira: connection (Jira tab), import stories, Sync, and a Jira issue on a task ──
let jiraInfo=null;
const jiraOn=()=>!!(jiraInfo&&jiraInfo.projectId===state.projectId&&jiraInfo.connection);
const jiraKeys=c=>String(c?.projectKey||'').split(',').filter(Boolean);
async function loadJira(){
 if(!state.projectId)return;
 const pid=state.projectId;
 try{const d=await api('/api/projects/'+encodeURIComponent(pid)+'/jira');if(pid!==state.projectId)return;jiraInfo={...d,projectId:pid};}catch(err){if(pid!==state.projectId)return;jiraInfo={projectId:pid,connection:null,stories:{},tasks:{},error:err.message||'Request failed'};}
 renderJiraHead();renderJiraTab();if(state.context)renderStoryList();if(state.tasks)renderTasks();
}
// Jira tab: one row, the project's Jira connection (like a repository in Source code).
function renderJiraTab(){
 if(!$('jiraRows'))return;
 const c=jiraOn()?jiraInfo.connection:null,manager=state.context?.projectRole==='PROJECT_MANAGER';
 // Not connected: "+ Connect Jira". Connected: "+ Add space" (same login, tick one more space).
 $('jiraConnect').textContent=c?'+ Add space':'+ Connect Jira';$('jiraConnect').hidden=!manager;
 // Shared settings (login, work types): one button at the top. Others can open it to view.
 const keys=c?jiraKeys(c):[];
 $('jiraCount').textContent=keys.length;
 // Could not load (e.g. the server was restarting): say so, and do not offer "+ Connect Jira" over a saved connection.
 if(jiraInfo?.projectId===state.projectId&&jiraInfo.error){$('jiraConnect').hidden=true;$('jiraConnLine').hidden=true;$('jiraRows').innerHTML='<tr><td colspan="8" class="text-danger">Could not load the Jira connection: '+esc(jiraInfo.error)+'. Refresh the page.</td></tr>';return;}
 if(!c){$('jiraConnLine').hidden=true;$('jiraRows').innerHTML='<tr><td colspan="8" class="tn-empty">Jira is not connected.'+(manager?' Use + Connect Jira if the client uses Jira.':' A project manager can connect it.')+'</td></tr>';return;}
 const site=c.siteUrl.replace(/^https:\/\//,''),typesOfSpace=k=>esc(String(c.spaces?.[k]?.types||c.issueType||'Story').split(',').join(', '));
 const inSpace=(o,k)=>Object.values(o||{}).filter(x=>String(x.key||'').toUpperCase().startsWith(k.toUpperCase()+'-')).length;
 // Last sync of a space: its own sync (row Sync) or the whole project's, whichever is newer.
 const syncOf=k=>{const sp=c.spaces?.[k]||{},own=sp.syncedAt&&(!c.lastSyncAt||new Date(sp.syncedAt)>=new Date(c.lastSyncAt));const at=own?sp.syncedAt:c.lastSyncAt,err=own?sp.error:c.lastSyncError;
  return err?'<span class="text-danger" title="'+esc(err)+'">Failed</span><div class="tn-muted small">'+esc(dateTime(at))+'</div>':at?esc(dateTime(at)):'<span class="tn-muted">Not yet</span>';};
 // One row per Jira space. Site, login and sync are shared by the project's spaces.
 // Shared connection (site, login) once at the top; each row is one space.
 $('jiraConnLine').hidden=false;
 $('jiraConnLine').innerHTML='Connected to <a class="tn-link" href="'+esc(c.siteUrl)+'" target="_blank" rel="noopener noreferrer">'+esc(site)+'</a> as '+esc(c.email);
 $('jiraRows').innerHTML=keys.map(k=>{
  // Created / Last updated of this space (when it was added, when its settings changed); older spaces fall back to the connection's.
  const s=inSpace(jiraInfo.stories,k),tk=inSpace(jiraInfo.tasks,k),sp=c.spaces?.[k]||{},name=sp.name;
  const actions=(manager?actionIcon('edit','data-jira-space-edit="'+esc(k)+'"','Edit space '+k):'')+(canRerun()?actionIcon('sync','data-jira-sync="'+esc(k)+'"','Sync space '+k+' now'):'')
   +(manager?actionIcon('remove','data-jira-remove-space="'+esc(k)+'"',keys.length>1?'Remove space '+k:'Disconnect Jira'):'');
  return '<tr><td>'+(name?'<strong>'+longText(name)+'</strong> ':'')+'<a class="tn-jira-key" href="'+esc(c.siteUrl+'/browse/'+encodeURIComponent(k))+'" target="_blank" rel="noopener noreferrer" title="Open '+esc(k)+' in Jira">'+esc(k)+'</a></td><td>'+typesOfSpace(k)+(sp.autoBug?'<div class="tn-muted small">Failed tests → Jira Bug</div>':'')+'</td><td data-sort="'+s+'">'+s+'</td><td data-sort="'+tk+'">'+tk+'</td><td>'+syncOf(k)+'</td>'+createdCell(sp.addedByName||c.createdByName,sp.addedAt||c.createdAt)+updatedCell(sp.updatedByName||sp.addedByName||c.createdByName,sp.updatedAt||sp.addedAt||c.createdAt,sp.addedByName||c.createdByName,sp.addedAt||c.createdAt)+'<td><span class="tn-icon-actions">'+actions+'</span></td></tr>';
 }).join('');
}
function renderJiraHead(){
 const on=jiraOn(),c=jiraInfo?.connection;
 ['jiraImportOpen'].forEach(x=>{if($(x))$(x).hidden=!on||!canRerun();});
 if($('jiraSyncInfo'))$('jiraSyncInfo').innerHTML=on?(c.lastSyncError?'<span class="text-danger" title="'+esc(c.lastSyncError)+'">Last Jira sync failed</span>':c.lastSyncAt?'Synced with Jira '+esc(dateTime(c.lastSyncAt)):''):'';
}
// The Jira key of an imported story (a link to Jira), shown under the story title.
function jiraStoryRef(x){
 const j=jiraOn()?jiraInfo.stories[x.id]:null;
 if(!j)return '<div class="tn-muted">'+esc(x.reference_no||'')+'</div>';
 return '<div class="tn-muted"><a class="tn-jira-key" href="'+esc(j.url)+'" target="_blank" rel="noopener noreferrer" title="Open '+esc(j.key)+' in Jira">Jira · '+esc(j.key)+'</a>'+(j.status?' · '+esc(j.status):'')+(j.changedAt?' · <span title="Text copied from Jira">updated from Jira '+esc(date(j.changedAt))+'</span>':'')+'</div>';
}
function jiraTaskRef(t){
 const j=jiraOn()?jiraInfo.tasks[t.id]:null;
 return j?' <a class="tn-jira-key" href="'+esc(j.url)+'" target="_blank" rel="noopener noreferrer" title="Jira issue '+esc(j.key)+(j.status?' · '+esc(j.status):'')+'">'+esc(j.key)+'</a>':'';
}
// Task popup: the Jira issue row (view), with a box to link / change / unlink it for QA and project managers.
function jiraTaskRow(t,role,editing){
 if(!jiraOn())return '';
 const j=jiraInfo.tasks[t.id],can=editing&&['PROJECT_MANAGER','QA'].includes(role);
 const shown=j?'<a class="tn-jira-key" href="'+esc(j.url)+'" target="_blank" rel="noopener noreferrer">'+esc(j.key)+'</a>'+(j.status?' · '+esc(j.status):''):'<span class="tn-muted">Not linked</span>';
 const edit=can?'<span class="tn-jira-link"><input id="taskJiraKey" class="form-control form-control-sm" maxlength="40" placeholder="'+esc(jiraKeys(jiraInfo.connection)[0]||'DEMO')+'-12" value="'+esc(j?.key||'')+'" aria-label="Jira issue key"><button type="button" class="btn btn-sm btn-outline-primary" data-task-jira="'+esc(t.id)+'">'+(j?'Change':'Link')+'</button>'+(j?'<button type="button" class="btn btn-sm btn-outline-secondary" data-task-jira-unlink="'+esc(t.id)+'">Unlink</button>':'')+'</span>':'';
 return '<div class="tn-kv"><span>Jira issue</span><span>'+shown+edit+(can?'<div class="tn-muted small">When this issue is Done in Jira, the task becomes Ready for retest. The retest result is written back to Jira.</div>':'')+'</span></div>';
}
// mode: 'connect' (first time), 'add' ("+ Add space": only new spaces can be ticked; login and work types locked),
// 'edit' ("Edit connection": login and work types only; spaces are added with + Add space and removed on their row).
let jiraAddMode=false,jiraEditMode=false,jiraSpaceKey='';
function openJiraSettings(mode='connect',spaceKey=''){
 if(jiraInfo?.projectId!==state.projectId||jiraInfo?.error){notice('The Jira connection is still loading or could not be loaded. Refresh the page and try again.');loadJira();return;}
 const c=jiraOn()?jiraInfo.connection:null,manager=state.context?.projectRole==='PROJECT_MANAGER';
 jiraAddMode=!!(mode==='add'&&c&&manager);jiraEditMode=!!(mode==='edit'&&c);jiraSpaceKey=mode==='space'&&c?spaceKey:'';
 // Intro text that fits what the popup is for.
 $('jiraSettingsIntro').textContent=jiraSpaceKey?'Choose which work types of '+jiraSpaceKey+' are imported as stories. Other spaces are not changed.':jiraAddMode?'Tick the new Jira spaces of this product. Spaces already connected stay as they are.':jiraEditMode?'Change the Jira login used for all spaces of this project.':'Connect this project\'s Jira Cloud site to import stories and link tasks to Jira issues.';
 $('jiraSettingsTitle').textContent=jiraSpaceKey?'Edit space '+jiraSpaceKey:jiraAddMode?'Add Jira space':jiraEditMode?'Edit Jira connection':'Jira connection';
 // Space edit: only that space's work types. Edit connection: only the login. Other parts of the popup are hidden.
 ['jiraSite','jiraEmail','jiraToken'].forEach(x=>$(x).closest('.tn-a11y-field').hidden=!!jiraSpaceKey);
 $('jiraTest').hidden=!!jiraSpaceKey;
 // Space edit only: "Create a Jira Bug for each failed test".
 $('jiraBugField').hidden=!jiraSpaceKey;$('jiraAutoBug').checked=!!(jiraSpaceKey&&c?.spaces?.[jiraSpaceKey]?.autoBug);$('jiraAutoBug').disabled=!manager;
 $('jiraSave').textContent=jiraAddMode?'Add space':'Save';
 $('jiraSite').value=c?.siteUrl?.replace(/^https:\/\//,'')||'';$('jiraEmail').value=c?.email||'';$('jiraToken').value='';
 $('jiraToken').placeholder=c?'Saved. Leave empty to keep it':'';
 ['jiraSite','jiraEmail','jiraToken','jiraLoadSpaces','jiraTest','jiraSave'].forEach(x=>$(x).disabled=!manager);
 if(jiraAddMode)['jiraSite','jiraEmail','jiraToken'].forEach(x=>$(x).disabled=true);
 $('jiraSettingsNote').className='tn-muted small';
 $('jiraSettingsNote').textContent=manager?'':'Only a project manager can change the Jira connection.';
 $('jiraLoadSpaces').closest('.tn-a11y-field').hidden=jiraEditMode||!!jiraSpaceKey;
 // Saved choices: spaces and work types. A manager sees them as ticked boxes (loaded from Jira), others as a list.
 jiraPick={keys:jiraKeys(c),types:String((jiraSpaceKey&&c?.spaces?.[jiraSpaceKey]?.types)||c?.issueType||'').split(',').filter(Boolean)};jiraSpaceList=[];
 $('jiraSpacesField').hidden=!c||jiraEditMode||!!jiraSpaceKey;$('jiraTypesField').hidden=!c||jiraEditMode;
 $('jiraSpaces').innerHTML=c?jiraPick.keys.map(k=>'<span class="tn-jira-key">'+esc(k)+'</span>').join(' '):'';
 $('jiraTypes').innerHTML=c?esc(jiraPick.types.join(', ')):'';
 $('jiraSettingsDialog').showModal();
 if(c&&manager)loadJiraSpaces();
}
// Load spaces: every Jira space the user can see, as checkboxes; then the work types of the ticked spaces.
let jiraSpaceList=[],jiraPick={keys:[],types:[]};
async function loadJiraSpaces(){
 const btn=$('jiraLoadSpaces');btn.disabled=true;$('jiraSettingsNote').className='tn-muted small';$('jiraSettingsNote').textContent='Loading spaces from Jira…';
 try{
  const f=jiraForm();
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira/spaces',{method:'POST',body:JSON.stringify({siteUrl:f.siteUrl,email:f.email,apiToken:f.apiToken})});
  jiraSpaceList=d.spaces||[];
  const keep=new Set(jiraPick.keys);
  $('jiraSpaces').innerHTML=jiraSpaceList.map(x=>{const on=keep.has(x.key),lock=jiraAddMode&&on;return '<label'+(lock?' title="Already connected"':'')+'><input type="checkbox" class="jira-space" value="'+esc(x.key)+'"'+(on||(!jiraAddMode&&jiraSpaceList.length===1)?' checked':'')+(lock?' disabled':'')+'> '+esc(x.name)+' <span class="tn-jira-key">'+esc(x.key)+'</span>'+(lock?' <span class="tn-muted small">Connected</span>':'')+'</label>';}).join('');
  $('jiraSpacesField').hidden=jiraEditMode||!!jiraSpaceKey;renderJiraTypes();$('jiraTypesField').hidden=jiraEditMode;
  const fresh=jiraSpaceList.filter(x=>!keep.has(x.key)).length;
  $('jiraSettingsNote').textContent=jiraSpaceKey?'':jiraEditMode?'Change the login (site, email, token). Spaces and their work types are on each row.':jiraAddMode?(fresh?fresh+' space'+(fresh===1?'':'s')+' not connected yet. Tick the ones of this product.':'All spaces this Jira user can see are already connected. Create the space in Jira first.'):jiraSpaceList.length+' space'+(jiraSpaceList.length===1?'':'s')+' found. Tick the spaces of this product.';
 }catch(err){jiraNote(err.message,false);}finally{btn.disabled=state.context?.projectRole!=='PROJECT_MANAGER';}
}
function renderJiraTypes(){
 if(jiraSpaceKey){
  const sp=jiraSpaceList.find(x=>x.key===jiraSpaceKey),types=sp?.types||jiraPick.types,pick=new Set(jiraPick.types);
  $('jiraTypes').innerHTML=types.map(t=>'<label><input type="checkbox" class="jira-type" value="'+esc(t)+'"'+(pick.has(t)?' checked':'')+'> '+esc(t)+'</label>').join('');$('jiraTypesField').hidden=false;return;
 }
 // Adding a space keeps the connection's work types (shown ticked and locked).
 if(jiraAddMode){$('jiraTypes').innerHTML=jiraPick.types.map(t=>'<label><input type="checkbox" class="jira-type" value="'+esc(t)+'" checked disabled> '+esc(t)+'</label>').join('');$('jiraTypesField').hidden=false;return;}
 const keys=[...document.querySelectorAll('.jira-space:checked')].map(x=>x.value);
 const shown=[...document.querySelectorAll('.jira-type')];
 const before=shown.length?shown.filter(x=>x.checked).map(x=>x.value):jiraPick.types;
 const types=[...new Set(jiraSpaceList.filter(x=>keys.includes(x.key)).flatMap(x=>x.types))];
 // Ticked: what was ticked before; otherwise Story, or Task when there is no Story.
 let pick=new Set(before.filter(t=>types.includes(t)));
 if(!pick.size)pick=new Set(types.includes('Story')?['Story']:types.includes('Task')?['Task']:[]);
 $('jiraTypes').innerHTML=types.length?types.map(t=>'<label><input type="checkbox" class="jira-type" value="'+esc(t)+'"'+(pick.has(t)?' checked':'')+'> '+esc(t)+'</label>').join(''):'<span class="tn-muted small">Tick a space first.</span>';
 $('jiraTypesField').hidden=false;
}
const jiraForm=()=>({siteUrl:$('jiraSite').value,email:$('jiraEmail').value,apiToken:$('jiraToken').value,
 projectKey:jiraEditMode?jiraPick.keys.join(','):document.querySelector('.jira-space')?[...document.querySelectorAll('.jira-space:checked')].map(x=>x.value).join(','):jiraPick.keys.join(','),
 issueType:jiraEditMode?jiraPick.types.join(','):document.querySelector('.jira-type')?[...document.querySelectorAll('.jira-type:checked')].map(x=>x.value).join(','):jiraPick.types.join(',')});
function jiraNote(text,ok){$('jiraSettingsNote').className='small '+(ok?'text-success':'text-danger');$('jiraSettingsNote').textContent=text;}
async function jiraSaveOrTest(save){
 if(jiraSpaceKey){
  const types=[...document.querySelectorAll('.jira-type:checked')].map(x=>x.value);
  if(!types.length){jiraNote('Tick at least one work type to import as stories.',false);return;}
  const btn=$('jiraSave');btn.disabled=true;jiraNote('Checking with Jira…',true);
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira/spaces/'+encodeURIComponent(jiraSpaceKey),{method:'PUT',body:JSON.stringify({issueType:types.join(','),autoBug:$('jiraAutoBug').checked})});$('jiraSettingsDialog').close();notice('Space '+jiraSpaceKey+' saved: imports '+types.join(', ')+($('jiraAutoBug').checked?'. Failed tests create a Jira Bug.':'.'),'success');await loadJira();}
  catch(err){jiraNote(err.message,false);}finally{btn.disabled=false;}
  return;
 }
 if(jiraAddMode){const added=jiraForm().projectKey.split(',').filter(k=>k&&!jiraPick.keys.includes(k));if(!added.length){jiraNote('Tick a new space to add.',false);return;}}
 {const f=jiraForm();if(!f.projectKey){jiraNote('Click Load spaces and tick at least one space.',false);return;}if(!f.issueType){jiraNote('Tick at least one work type to import as stories.',false);return;}}
 const btn=$(save?'jiraSave':'jiraTest');btn.disabled=true;jiraNote('Checking with Jira…',true);$('jiraSettingsNote').className='tn-muted small';
 try{
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira'+(save?'':'/test'),{method:save?'PUT':'POST',body:JSON.stringify(jiraForm())});
  jiraNote('Connected as '+d.user+' · Jira project '+d.project+'.',true);
  if(save){const added=jiraAddMode?jiraForm().projectKey.split(',').filter(k=>k&&!jiraPick.keys.includes(k)):[];$('jiraSettingsDialog').close();notice(added.length?'Space '+added.join(', ')+' added.':'Jira connected: '+d.project+'.','success');await loadJira();}
 }catch(err){jiraNote(err.message,false);}finally{btn.disabled=false;}
}
let jiraIssues=[],jiraFindSeq=0;
// Import popup → "Test as" (same names as the story type tags): the Jira label decides (api / security / functional, any
// capitals); a story without one gets the AI's suggestion; the person can change it before importing.
const JIRA_TEST_AS=[['FUNCTIONAL','Functional'],['API','API'],['SECURITY','Security']];
function jiraTestAsCell(x){
 if(x.storyId)return '<span class="tn-muted">—</span>';
 const v=x.labelKind||'FUNCTIONAL',hint=x.labelKind?'Jira':'AI checking…';
 // Small own dropdown (the browser's own select list can't be made small): a button + a short list, works with mouse and keys.
 return '<div class="jk"><input type="hidden" class="jira-kind" data-key="'+esc(x.key)+'" value="'+v+'"><button type="button" class="jk-btn" aria-haspopup="listbox" aria-expanded="false"><span class="visually-hidden">Test '+esc(x.key)+' as </span><span class="jk-val">'+jkLabel(v)+'</span></button><ul class="jk-list" role="listbox" aria-label="Test '+esc(x.key)+' as" hidden>'+JIRA_TEST_AS.map(([k,t])=>'<li role="option" tabindex="-1" data-v="'+k+'" aria-selected="'+(k===v)+'">'+t+'</li>').join('')+'</ul></div>'
  +'<div class="tn-muted small jira-kind-hint" data-key="'+esc(x.key)+'"'+(x.labelKind?'':' data-ai="1"')+'>'+esc(hint)+'</div>';
}
const jkLabel=k=>(JIRA_TEST_AS.find(x=>x[0]===k)||JIRA_TEST_AS[0])[1];
function jkSet(wrap,v,byHand){
 const inp=wrap.querySelector('.jira-kind');inp.value=v;wrap.querySelector('.jk-val').textContent=jkLabel(v);
 wrap.querySelectorAll('li').forEach(li=>li.setAttribute('aria-selected',String(li.dataset.v===v)));
 if(byHand){inp.dataset.touched='1';const h=document.querySelector('.jira-kind-hint[data-key="'+CSS.escape(inp.dataset.key)+'"]');if(h){h.textContent='Manual';h.title='';}}
}
function jkClose(focusBtn){const open=document.querySelector('.jk-list:not([hidden])');if(!open)return;open.hidden=true;const b=open.parentElement.querySelector('.jk-btn');b.setAttribute('aria-expanded','false');if(focusBtn)b.focus();}
function jkOpen(wrap){
 jkClose();const b=wrap.querySelector('.jk-btn'),l=wrap.querySelector('.jk-list'),r=b.getBoundingClientRect();
 l.hidden=false;l.style.minWidth=r.width+'px';l.style.left=r.left+'px';
 const below=r.bottom+2+l.offsetHeight<=innerHeight;l.style.top=(below?r.bottom+2:r.top-2-l.offsetHeight)+'px';
 b.setAttribute('aria-expanded','true');(l.querySelector('[aria-selected="true"]')||l.firstElementChild).focus();
}
document.addEventListener('click',e=>{
 const b=e.target.closest('.jk-btn'),li=e.target.closest('.jk-list li');
 if(b){const l=b.parentElement.querySelector('.jk-list');if(l.hidden)jkOpen(b.parentElement);else jkClose(true);}
 else if(li){jkSet(li.closest('.jk'),li.dataset.v,true);jkClose(true);}
 else if(!e.target.closest('.jk-list'))jkClose();
});
document.addEventListener('keydown',e=>{
 const b=e.target.closest?.('.jk-btn'),li=e.target.closest?.('.jk-list li');
 if(b&&['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();jkOpen(b.parentElement);}
 else if(li){
  const items=[...li.parentElement.children],i=items.indexOf(li);
  if(e.key==='ArrowDown'){e.preventDefault();items[Math.min(i+1,items.length-1)].focus();}
  else if(e.key==='ArrowUp'){e.preventDefault();items[Math.max(i-1,0)].focus();}
  else if(e.key==='Home'){e.preventDefault();items[0].focus();}
  else if(e.key==='End'){e.preventDefault();items[items.length-1].focus();}
  else if(e.key==='Enter'||e.key===' '){e.preventDefault();jkSet(li.closest('.jk'),li.dataset.v,true);jkClose(true);}
  else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();jkClose(true);}
  else if(e.key==='Tab')jkClose();
 }
},true);
document.addEventListener('scroll',e=>{if(!e.target.closest?.('.jk-list'))jkClose();},true);
async function jiraSuggestTypes(seq){
 const keys=jiraIssues.filter(x=>!x.storyId&&!x.labelKind).map(x=>x.key).slice(0,50);if(!keys.length)return;
 const hint=k=>document.querySelector('.jira-kind-hint[data-key="'+CSS.escape(k)+'"]');
 let d;try{d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira/suggest-types',{method:'POST',body:JSON.stringify({keys})});}catch(err){d={types:{},error:err.message};}
 if(seq!==jiraFindSeq)return;
 for(const k of keys){
  const h=hint(k),sel=document.querySelector('.jira-kind[data-key="'+CSS.escape(k)+'"]'),g=d.types?.[k];if(!h||!sel)continue;
  if(g&&!sel.dataset.touched){jkSet(sel.closest('.jk'),g.type);h.textContent='AI';h.title=g.reason||'Suggested by AI from the story';}
  else if(!g&&!sel.dataset.touched){h.textContent=d.error?'AI not available':'No label';h.title=d.error||'';}
 }
}
async function findJiraIssues(){
 const seq=++jiraFindSeq;
 $('jiraImportRows').innerHTML='<tr><td colspan="7" class="tn-empty">Loading stories from Jira…</td></tr>';$('jiraImportAll').checked=false;jiraImportCount();
 try{
  const q=new URLSearchParams({filter:$('jiraImportFilter').value,q:$('jiraImportSearch').value.trim(),space:$('jiraImportSpace').value||''});
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira/issues?'+q);if(seq!==jiraFindSeq)return;jiraIssues=d.issues||[];
  $('jiraImportMeta').textContent='Jira '+String(d.projectKey||'').split(',').join(', ')+' · '+jiraIssues.length+' stor'+(jiraIssues.length===1?'y':'ies')+' found.';
  $('jiraImportRows').innerHTML=jiraIssues.map(x=>'<tr><td>'+(x.storyId?'':'<input type="checkbox" class="jira-pick" value="'+esc(x.key)+'" aria-label="Import '+esc(x.key)+'" checked>')+'</td><td><a class="tn-jira-key" href="'+esc(x.url)+'" target="_blank" rel="noopener noreferrer">'+esc(x.key)+'</a> <strong>'+esc(x.title)+'</strong></td><td>'+jiraTestAsCell(x)+'</td><td>'+esc(x.status||'—')+'</td><td>'+priorityTag(x.priority)+'</td><td>'+(x.hasCriteria?'Yes':'<span class="tn-muted" title="Add an Acceptance criteria heading in the Jira description for better tests">None</span>')+'</td><td>'+(x.storyId?'<span class="tn-rpt-badge pass">Imported</span>':'<span class="tn-muted">—</span>')+'</td></tr>').join('')||'<tr><td colspan="7" class="tn-empty">No Jira stories match.</td></tr>';
  jiraImportCount();jiraSuggestTypes(seq);
 }catch(err){if(seq!==jiraFindSeq)return;$('jiraImportRows').innerHTML='<tr><td colspan="7" class="text-danger">'+esc(err.message)+'</td></tr>';}
}
// After import: what to do next for the types that were imported.
function jiraImportNext(list){
 const has=t=>(list||[]).some(x=>x.type===t),tips=[];
 if(has('FUNCTIONAL'))tips.push('Functional: choose the pages and start testing as usual.');
 if(has('API'))tips.push('API: open the story, pick the API and its endpoints (Suggest from story).');
 if(has('SECURITY'))tips.push('Security: open the story with Edit, tick the security tests and the pages / APIs to check.');
 return tips.join(' ');
}
function jiraImportCount(){
 const all=document.querySelectorAll('.jira-pick').length,n=document.querySelectorAll('.jira-pick:checked').length;
 $('jiraImportCount').textContent=all?n+' of '+all+' new stor'+(all===1?'y':'ies')+' selected':'No new stories to import';
 $('jiraImportGo').textContent=n?'Import '+n+' stor'+(n===1?'y':'ies'):'Import';$('jiraImportGo').disabled=!n;
 $('jiraImportAll').checked=!!all&&n===all;$('jiraImportAll').indeterminate=n>0&&n<all;$('jiraImportAll').disabled=!all;
}
async function jiraSync(btn){
 const space=btn.dataset.jiraSync||'';btn.disabled=true;btn.classList.add('tn-spin');
 try{
  const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira/sync',{method:'POST',body:JSON.stringify({space:space||null})});
  const parts=[d.stories.updated?d.stories.updated+' stor'+(d.stories.updated===1?'y':'ies')+' updated from Jira':'',d.tasks.ready?d.tasks.ready+' task'+(d.tasks.ready===1?'':'s')+' ready for retest (Done in Jira)':'',d.tasks.commented?d.tasks.commented+' retest result'+(d.tasks.commented===1?'':'s')+' sent to Jira':'',d.stories.missing+d.tasks.missing?(d.stories.missing+d.tasks.missing)+' not found in Jira':''].filter(Boolean);
  notice((space?'Space '+space+' synced. ':'Jira sync done. ')+(parts.join(' · ')||'Nothing changed.'),'success');
  await loadWorkspace();await loadJira();
 }catch(err){notice(err.message);await loadJira();}finally{btn.disabled=false;btn.classList.remove('tn-spin');}
}
document.addEventListener('click',async e=>{
 const t=e.target;
 if(t.closest('#jiraConnect'))openJiraSettings(jiraOn()?'add':'connect');
 else if(t.closest('#jiraEditConn'))openJiraSettings('edit');
 else if(t.closest('[data-jira-space-edit]'))openJiraSettings('space',t.closest('[data-jira-space-edit]').dataset.jiraSpaceEdit);
 else if(t.closest('[data-jira-sync]'))jiraSync(t.closest('[data-jira-sync]'));
 else if(t.closest('#jiraLoadSpaces'))loadJiraSpaces();
 else if(t.closest('#jiraSettingsCancel'))$('jiraSettingsDialog').close();
 else if(t.closest('#jiraTest'))jiraSaveOrTest(false);
 else if(t.closest('#jiraSave'))jiraSaveOrTest(true);
 else if(t.closest('[data-jira-remove-space]')){
  // Remove one space; removing the last one disconnects Jira. Imported stories and tasks always stay.
  const k=t.closest('[data-jira-remove-space]').dataset.jiraRemoveSpace,c=jiraInfo?.connection,rest=jiraKeys(c).filter(x=>x!==k);
  if(!c)return;
  if(!rest.length){
   if(!(await confirmDanger({title:'Disconnect Jira?',message:'Remove space '+k+' and disconnect Jira from this project?',note:'Imported stories and tasks stay in TestNexus.',confirmLabel:'Disconnect'})))return;
   try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira',{method:'DELETE'});notice('Jira disconnected.','success');await loadJira();}catch(err){notice(err.message);}
   return;
  }
  if(!(await confirmDanger({title:'Remove space?',message:'Remove space '+k+' from this project\'s Jira connection?',note:'Stories already imported from '+k+' stay in TestNexus; they are no longer synced.',confirmLabel:'Remove'})))return;
  try{await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira',{method:'PUT',body:JSON.stringify({siteUrl:c.siteUrl,email:c.email,apiToken:'',projectKey:rest.join(','),issueType:c.issueType})});notice('Space '+k+' removed.','success');await loadJira();}catch(err){notice(err.message);}
 }
 else if(t.closest('#jiraImportOpen')){const ks=jiraKeys(jiraInfo?.connection);$('jiraImportSpace').innerHTML='<option value="">All spaces</option>'+ks.map(k=>'<option value="'+esc(k)+'">'+esc(k)+'</option>').join('');$('jiraImportSpace').hidden=ks.length<2;$('jiraImportSearch').value='';$('jiraImportSearch').placeholder='Search text or key ('+(jiraKeys(jiraInfo?.connection)[0]||'DEMO')+'-12)';$('jiraImportDialog').showModal();findJiraIssues();}
 else if(t.closest('#jiraImportClose')||t.closest('#jiraImportCancel'))$('jiraImportDialog').close();
 else if(t.closest('#jiraImportGo')){
  const keys=[...document.querySelectorAll('.jira-pick:checked')].map(x=>x.value),btn=$('jiraImportGo');btn.disabled=true;btn.textContent='Importing…';
  try{
   const env=(state.context?.environments||[]).find(x=>x.is_default&&x.is_active!==false);
   const types=Object.fromEntries([...document.querySelectorAll('.jira-kind')].filter(x=>keys.includes(x.dataset.key)).map(x=>[x.dataset.key,x.value]));
   const d=await api('/api/projects/'+encodeURIComponent(requireProject())+'/jira/import',{method:'POST',body:JSON.stringify({keys,environmentId:env?.id||null,types})});
   $('jiraImportDialog').close();
   notice(d.imported.length+' stor'+(d.imported.length===1?'y':'ies')+' imported from Jira.'+(d.skipped.length?' Not imported: '+d.skipped.map(x=>x.key+' ('+x.reason+')').join(', ')+'.':' '+jiraImportNext(d.imported)),d.imported.length?'success':'warning');
   await loadWorkspace();await loadJira();
  }catch(err){notice(err.message);}finally{jiraImportCount();}
 }
 else if(t.closest('[data-task-jira]')||t.closest('[data-task-jira-unlink]')){
  const b=t.closest('[data-task-jira]')||t.closest('[data-task-jira-unlink]'),id=b.dataset.taskJira||b.dataset.taskJiraUnlink,key=b.dataset.taskJiraUnlink?'':$('taskJiraKey')?.value.trim()||'';
  if(!key&&!b.dataset.taskJiraUnlink){notice('Enter the Jira issue key, for example '+(jiraKeys(jiraInfo?.connection)[0]||'DEMO')+'-12.');return;}
  b.disabled=true;
  try{await api('/api/work-items/'+encodeURIComponent(id)+'/jira',{method:'PUT',body:JSON.stringify({issueKey:key})});await loadJira();await openTask(id);notice(key?'Task linked to Jira issue '+key.toUpperCase()+'.':'Task unlinked from Jira.','success');}catch(err){notice(err.message);}finally{b.disabled=false;}
 }
});
document.addEventListener('change',e=>{
 if(e.target.classList?.contains('jira-space'))renderJiraTypes();
 else if(e.target.id==='jiraImportAll'){document.querySelectorAll('.jira-pick').forEach(x=>x.checked=e.target.checked);jiraImportCount();}
 else if(e.target.classList?.contains('jira-pick'))jiraImportCount();
});
// Same as other searches: results update while typing (asks Jira after a short pause), and when the dropdown changes.
let jiraFindTimer=null;
$('jiraImportSearch')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(jiraFindTimer);findJiraIssues();}});
$('jiraImportSearch')?.addEventListener('input',()=>{clearTimeout(jiraFindTimer);jiraFindTimer=setTimeout(findJiraIssues,500);});
$('jiraImportFilter')?.addEventListener('change',()=>{clearTimeout(jiraFindTimer);findJiraIssues();});
$('jiraImportSpace')?.addEventListener('change',()=>{clearTimeout(jiraFindTimer);findJiraIssues();});
// Shared with workspace-mcp.js (the Administration MCP access card).
window.TestNexusWorkspace={$,esc,api,state,actionIcon,confirmDanger,notice,dateTime,initialsOf};
initialize();
})();
