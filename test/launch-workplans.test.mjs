import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mount,until,click,change,submit,button,weeklyFixture,basicStore} from './react-workspace-helpers.mjs';
import {weeklySubmissionProblem} from '../src/workspace/weeklyValidation.js';
const json=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const source=json('supabase/seeds/2026/q4-must-get-dones.json');
const map=json('supabase/seeds/2027/red-workplan-mapping.json');
const toTactic=t=>({...t,content:t,objectiveTitle:map.objectives.find(o=>o.id===t.objectiveId)?.title,department:map.department,kpis:map.kpiLinks.filter(k=>k.tacticId===t.id),metricIds:map.kpiLinks.filter(k=>k.tacticId===t.id).flatMap(k=>k.existingMetricIds),status:t.statusText,note:'',completedMilestones:[],revision:1,canEdit:true,title:t.text});
const tactics=map.tactics.map(toTactic);
const field=(d,label)=>{const n=[...d.querySelectorAll('label')].find(n=>n.textContent.replace(/\s*\*$/,'')===label);return n && d.getElementById(n.htmlFor);};

test('Q4 completion and reopening keep source notes and linked KPI identities; failed standing save retains text',async()=>{
 const data={canEdit:true,items:source.map(i=>({...i,sourceStanding:i.standing,completed:false,revision:1}))};let fail=false;const calls=[],opened=[];
 const store={commitments:async()=>structuredClone(data),saveCommitment:async p=>{if(fail)throw Error('Connection failed');calls.push(p);const i=data.items.find(i=>i.id===p.id);assert.equal(p.expectedRevision,i.revision);i.revision++;if(p.action==='complete')i.completed=p.completed;else i.standing=p.standing;}};
 const h=await mount('MustGetDones',store,{month:'2026-11',metrics:[{id:'community-relations-1',name:'Contributed Revenue'}],onOpenMetric:id=>opened.push(id)});
 try{
  await until(()=>h.d.querySelectorAll('[data-commitment]').length===10);
  const item=()=>h.d.querySelector('[data-commitment="q4-2026-fundraising"]');
  click(h.w,button(item(),'Contributed Revenue'));assert.deepEqual(opened,['community-relations-1']);
  click(h.w,button(item(),'Mark complete'));await until(()=>item().classList.contains('is-complete'));
  assert.equal(data.items[0].sourceStanding,'$848,941');assert.deepEqual(data.items[0].metricIds,['community-relations-1']);
  click(h.w,button(item(),'Reopen'));await until(()=>!item().classList.contains('is-complete'));
  click(h.w,button(item(),'Edit standing'));await until(()=>h.d.querySelector('[role="dialog"] textarea'));
  change(h.w,h.d.querySelector('[role="dialog"] textarea'),'New reported standing; launch baseline preserved');fail=true;submit(h.w,h.d.querySelector('[role="dialog"] form'));
  await until(()=>h.d.querySelector('[role="dialog"] [role="alert"]'));
  assert.equal(h.d.querySelector('[role="dialog"] textarea').value,'New reported standing; launch baseline preserved');
  fail=false;submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
  assert.ok(item().textContent.includes('Standing at launch'));assert.equal(data.items[0].sourceStanding,'$848,941');assert.equal(calls.length,3);
 }finally{h.close();}
});
test('view-only Q4 controls cannot save and still show all standing notes',async()=>{
 const store={commitments:async()=>({canEdit:true,items:source.map(i=>({...i,sourceStanding:i.standing}))}),workspaceSession:()=>({allowWrites:false})};
 const h=await mount('MustGetDones',store,{month:'2026-11',metrics:[],onOpenMetric:()=>{}});
 try{await until(()=>h.d.querySelectorAll('[data-commitment]').length===10);assert.equal(button(h.d,'Mark complete'),undefined);assert.equal(button(h.d,'Edit standing'),undefined);assert.ok(h.d.body.textContent.includes('No PHFA attorney assigned'));}finally{h.close();}
});
test('workplans retain project-specific tactics and source goals while progress saves separately',async()=>{
 const data={year:2027,tactics:structuredClone(tactics)},calls=[];
 const h=await mount('Workplans',{workplans:async()=>structuredClone(data),scorecards:async()=>({metrics:[],observations:[]}),saveWorkplan:async p=>{calls.push(p);const t=data.tactics.find(t=>t.id===p.id);Object.assign(t,{note:p.note,status:p.status,completedMilestones:p.completedMilestones,revision:t.revision+1});}});
 try{await until(()=>h.d.querySelectorAll('[data-tactic]').length===10);assert.ok(h.d.body.textContent.includes('Cornerstone at 6th and Chestnut'));assert.ok(h.d.body.textContent.includes('College Avenue Phase II'));
  const card=h.d.querySelector('[data-tactic="2027-red-tactic-02"]');click(h.w,card.querySelector('summary'));click(h.w,card.querySelector('summary button[title="Edit workplan"]'));await until(()=>h.d.querySelector('[role="dialog"] textarea'));
  change(h.w,field(h.d,'Progress note'),'Options reviewed');change(h.w,h.d.querySelector('[role="dialog"] select'),'On track');click(h.w,h.d.querySelector('[role="dialog"] input[type="checkbox"]'));click(h.w,button(h.d.querySelector('[role="dialog"]'),'Link project plan'));change(h.w,field(h.d,'Project plan title'),'Development schedule');change(h.w,field(h.d,'Project plan link'),'https://example.com/development');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
  assert.equal(calls[0].note,'Options reviewed');assert.equal(calls[0].projectLinks[0].url,'https://example.com/development');assert.equal('ownerIds' in calls[0],false);
  assert.equal(calls[0].id,'2027-red-tactic-02');assert.deepEqual(Array.from(calls[0].completedMilestones),['Q1']);assert.equal(data.tactics[1].content.text,map.tactics[1].text);assert.equal(data.tactics[1].metricIds.length,0);
 }finally{h.close();}
});
test('only an imported KPI-free department tactic can submit without KPI links',()=>{
 const entry={id:'e',commitmentType:'department',title:'Document disposition options',desiredResult:'Options ready',due:'2027-01-08',departmentPriorityId:'2027-red-tactic-02',kpiIds:[],tasks:[]};
 const document={capacity:'capacity',entries:[entry]};assert.equal(weeklySubmissionProblem(document,true,tactics),'');
 assert.match(weeklySubmissionProblem(document,true,[]),/select at least one KPI/);
 assert.match(weeklySubmissionProblem({...document,entries:[{...entry,departmentPriorityId:'2027-red-tactic-03'}]},true,tactics),/select at least one KPI/);
});
test('weekly tactic selection preselects its KPIs and retains supplied milestone context',async()=>{
 const data=weeklyFixture();data.week='2027-01-04';data.kpis=[{id:'red-construction-complete',name:'Construction complete',scope:'department'}];data.workplanContext={tactics};data.departmentalObjectives=tactics.map(t=>({id:t.id,title:t.title,department:t.department,active:true}));
 const entry={id:'one',title:'Construction review',desiredResult:'Review completed',commitmentType:'department',departmentPriorityId:'2027-red-tactic-03',due:'2027-01-08',status:'good',kpiIds:['red-construction-complete'],tasks:[]};
 data.records=[{positionId:'finance',revision:1,draft:{capacity:'capacity',entries:[entry]},submitted:null}];const saved=[];
 const h=await mount('Weekly',{weekly:async()=>data,saveWeekly:async(p,finalizing)=>{saved.push({p,finalizing});data.records[0].submitted=p.draft;data.records[0].draft=p.draft;data.records[0].firstAt='2026-12-31T12:00:00Z';data.records[0].revision++;}});
 try{await until(()=>h.d.querySelector('[data-view="mine"]'));click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>h.d.querySelector('.weekly-workplan-context') && !h.d.querySelector('#weekly-position').disabled);
  assert.ok(h.d.querySelector('.weekly-workplan-context').textContent.includes('Develop New Affordable Housing'));assert.ok(h.d.querySelector('.weekly-workplan-context').textContent.includes('Construction at 25%'));
  const quarter=h.d.querySelector('.weekly-workplan-context select');change(h.w,quarter,'Q2');submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>saved.length===1);assert.equal(saved[0].p.draft.entries[0].milestoneQuarter,'Q2');assert.equal(saved[0].p.draft.entries[0].departmentPriorityId,'2027-red-tactic-03');await until(()=>h.d.querySelector('#my-submitted-priorities'));await new Promise(r=>setTimeout(r,150));
 }finally{h.close();}
});
test('OLT uses the personal workspace API and retains create and rename tools',async()=>{
 const data={metrics:[],observations:[],canEdit:true,quarterLabel:'Q4 2026',quarterStart:'2026-10-01',theme:null,workspaces:[]};const saved=[];
 const h=await mount('EltWorkspace',{scorecards:async()=>data,oltWorkspace:async()=>structuredClone(data),saveOltWorkspace:async p=>{saved.push(p);data.workspaces.push({id:p.id,title:p.title,revision:1,metricIds:[]});}},{kind:'olt'});
 try{await until(()=>h.d.querySelector('[aria-label="Create workspace"]'));click(h.w,h.d.querySelector('[aria-label="Create workspace"]'));await until(()=>h.d.querySelector('[role="dialog"] input'));change(h.w,h.d.querySelector('[role="dialog"] input'),'My workplanning');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>h.d.querySelector('.elt-title-button'));assert.equal(saved[0].title,'My workplanning');}finally{h.close();}
});


test('navigation unifies leadership routes into Quarterly and keeps Admin in account actions',async()=>{
 for(const route of ['#leadership','#olt','#quarterly']) {
  const calls=[];
  const store=basicStore({access:async()=>({roles:['olt'],admin:true,metrics:true,scorecards:true,weekly:true}),quarterly:async()=>{calls.push('quarterly');return {canEdit:true,quarterLabel:'Q4 2026',quarterStart:'2026-10-01'};},commitments:async()=>({items:[],canEdit:true})});
  const h=await mount('App',store,{},route);
  try{await until(()=>h.d.querySelector('.main-navigation') && calls.length);
   assert.deepEqual([...h.d.querySelectorAll('.main-navigation [data-surface]')].map(n=>n.dataset.surface),['strategic','annual','quarterly','weekly','workplans','learn']);
   assert.ok(h.d.querySelector('.account-actions [data-surface="admin"]'));
   assert.ok(h.d.querySelector('.account-actions .sign-out'));
   assert.match(h.d.body.textContent,/Quarterly dashboard/);
  }finally{h.close();}
 }
});

test('an empty Q1 supports new commitments without changing the preserved Q4 panel',async()=>{
 const data={canEdit:true,items:[]},calls=[];
 const h=await mount('MustGetDones',{commitments:async date=>{assert.equal(date,'2027-02-01');return structuredClone(data);},saveCommitment:async p=>{calls.push(p);data.items.push({...p,revision:1,standing:'',sourceStanding:'',completed:false});}},{month:'2027-02',metrics:[],onOpenMetric:()=>{}});
 try{await until(()=>button(h.d,'Add must get done'));assert.match(h.d.body.textContent,/Q1 must get dones/);click(h.w,button(h.d,'Add must get done'));await until(()=>field(h.d,'Must get done'));
  change(h.w,field(h.d,'Must get done'),'Finish project review');change(h.w,field(h.d,'Owner'),'Marisa Rhoads');submit(h.w,h.d.querySelector('[role="dialog"] form'));
  await until(()=>h.d.querySelector('[data-commitment]'));assert.equal(calls[0].quarterStart,'2027-01-01');assert.equal(calls[0].owner,'Marisa Rhoads');assert.equal(calls[0].action,'create');
 }finally{h.close();}
});

test('workplan creation is exposed by leadership capability, uses the chosen year and closes after saving',async()=>{
 for(const [canCreate,allowWrites,visible] of [[true,true,true],[false,true,false],[true,false,false]]){
 const calls=[],h=await mount('Workplans',{workplans:async()=>({tactics:[],departments:['Finance'],canCreate}),scorecards:async()=>({metrics:[]}),workspaceSession:()=>({allowWrites}),createWorkplan:async p=>calls.push(p)}, {},'#workplans?year=2026');
 try{await until(()=>h.d.querySelector('.workplan-filters'));const plus=h.d.querySelector('[aria-label="Create workplan"]');assert.equal(!!plus,visible);if(!visible)continue;
 assert.ok(h.d.querySelector('[aria-label="Previous plan year"]').disabled);click(h.w,h.d.querySelector('[aria-label="Next plan year"]'));await until(()=>h.d.querySelector('[aria-label="Create workplan"]'));click(h.w,h.d.querySelector('[aria-label="Create workplan"]'));
 const modal=h.d.querySelector('[role="dialog"]');change(h.w,modal.querySelector('select'),'Finance');change(h.w,modal.querySelector('textarea'),'Improve forecasting');submit(h.w,modal.querySelector('form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
 assert.equal(calls[0].year,2027);assert.equal(calls[0].department,'Finance');assert.equal(calls[0].title,'Improve forecasting');assert.equal('kpiOwners' in calls[0],false);
 }finally{h.close();}
 }
});
test('KPI authorizations are explicit in workplan editing and readonly for ordinary owners',async()=>{
 for(const canAssignOwners of [true,false]){
 const tactic={...tactics[0],id:'authorization',metricIds:['cash'],kpis:[],canAssignOwners,authorizableMetricIds:['cash'],kpiOwners:[],ownerIds:['staff']},calls=[];
 const h=await mount('Workplans',{workplans:async()=>({tactics:[tactic],people:[{id:'staff',name:'Named Staff'}]}),scorecards:async()=>({metrics:[{id:'cash',name:'Cash',ownerDepartments:[tactic.department]}]}),saveWorkplan:async p=>calls.push(p)});
 try{await until(()=>h.d.querySelector('[data-tactic]'));click(h.w,h.d.querySelector('summary button[title="Edit workplan"]'));assert.match(h.d.querySelector('[role="dialog"]').textContent,/KPI update authorizations/);
 const grant=h.d.querySelector('[name="kpiAuthorization"]');assert.equal(!!grant,canAssignOwners);if(grant)click(h.w,grant);
 submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
 if(canAssignOwners)assert.deepEqual(JSON.parse(JSON.stringify(calls[0].kpiOwners)),[{metricId:'cash',userId:'staff'}]);else assert.equal('kpiOwners' in calls[0],false);
 }finally{h.close();}
 }
});

test('quarter and year selection keeps themes, commitments and KPI readings in the same reporting quarter',async()=>{
 const boards=[],readings=[],commitments=[],saves=[],themes=new Map();
 const store={quarterly:async date=>{boards.push(date);return {canEdit:true,quarterStart:date,quarterLabel:'Q'+Math.ceil(Number(date.slice(5,7))/3)+' '+date.slice(0,4),theme:themes.get(date)};},scorecards:async month=>{readings.push(month);return {metrics:[],observations:[]};},commitments:async date=>{commitments.push(date);return {canEdit:true,items:[]};},saveQuarterly:async p=>{saves.push(p);themes.set(p.quarterStart,{title:p.title,revision:1});},saveCommitment:async p=>saves.push(p)};
 const h=await mount('Quarterly',store);
 try{await until(()=>field(h.d,'Quarter') && button(h.d,'Set theme'));assert.equal(h.d.querySelector('input[type="month"]'),null);
 const now=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));assert.equal(field(h.d,'Year').value,now.year);assert.equal(field(h.d,'Quarter').value,String(Math.ceil(Number(now.month)/3)));
 for(const [year,quarter,start,end] of [[2026,1,'2026-01-01','2026-03'],[2026,2,'2026-04-01','2026-06'],[2026,3,'2026-07-01','2026-09'],[2027,4,'2027-10-01','2027-12'],[2027,1,'2027-01-01','2027-03']]){
 change(h.w,field(h.d,'Year'),year);change(h.w,field(h.d,'Quarter'),quarter);
 await until(()=>boards.at(-1)===start && readings.at(-1)===end && commitments.at(-1)===start && button(h.d,'Set theme') && h.d.querySelector('.must-get-dones')?.textContent.includes('Q'+quarter+' must get dones'));
 assert.match(h.d.querySelector('.must-get-dones').textContent,new RegExp('Q'+quarter+' must get dones'));
 }
 click(h.w,button(h.d,'Set theme'));change(h.w,field(h.d,'Quarterly theme'),'Deliver Q1 priorities');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
 assert.equal(saves[0].quarterStart,'2027-01-01');assert.equal(saves[0].title,'Deliver Q1 priorities');
 click(h.w,button(h.d,'Add must get done'));change(h.w,field(h.d,'Must get done'),'Q1 commitment');change(h.w,field(h.d,'Owner'),'Workplan owner');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
 assert.equal(saves[1].quarterStart,'2027-01-01');
 change(h.w,field(h.d,'Year'),2026);change(h.w,field(h.d,'Quarter'),4);await until(()=>boards.at(-1)==='2026-10-01' && h.d.body.textContent.includes('Bringing it Home in Q4'));
 }finally{h.close();}
});

test('Workplans opens on the selected year and remembers filters across My Workspaces',async()=>{
 let loads=0;
 const h=await mount('Workplans',{workplans:async()=>({tactics:structuredClone(tactics)}),scorecards:async()=>({metrics:[],observations:[]}),oltWorkspace:async()=>{loads++;return {canEdit:true,workspaces:[]};}}, {},'#workplans?year=2027');
 try{
  await until(()=>h.d.querySelector('.workplan-filters'));
  assert.equal(loads,0);assert.match(h.d.body.textContent,/2027 Workplans/);
  const year=h.d.querySelector('.workplan-year');
  click(h.w,year.querySelector('[aria-label="Previous plan year"]'));
  await until(()=>year.textContent==='2026' && h.d.querySelector('.workplan-filters'));
  h.w.flushTest(()=>year.querySelector('[aria-label="Next plan year"]').dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})));
  await until(()=>year.textContent==='2027' && h.d.querySelector('.workplan-filters'));
  change(h.w,h.d.querySelector('.workplan-filters input'),'Cornerstone');
  click(h.w,h.d.querySelector('[data-deck-next]'));
  await until(()=>h.d.querySelector('.is-active [aria-label="Create workspace"]'));
  assert.ok(h.d.querySelector('[data-deck-panel="0"]').hasAttribute('inert'));
  click(h.w,h.d.querySelector('[data-deck-previous]'));
  assert.equal(h.d.querySelector('.is-active .workplan-filters input').value,'Cornerstone');
 }finally{h.close();}
});
test('SharePoint shortcut saves only on the chosen priority and preserves its caption and other links',async()=>{
 const plans=structuredClone(tactics.slice(0,2));plans[0].canEdit=false;
 const target=plans[1];target.content.navigationCaption='Revenue strategy';target.projectLinks=[{title:'Other',url:'https://example.org/doc'}];target.status='On track';
 let saved;
 const h=await mount('Workplans',{workplans:async()=>({tactics:structuredClone(plans)}),scorecards:async()=>({metrics:[],observations:[]}),saveWorkplan:async payload=>{saved=payload;target.projectLinks=payload.projectLinks;}});
 try{
  await until(()=>h.d.querySelector('.plan-shortcuts button[title="Link SharePoint project plan"]'));
  assert.equal(h.d.querySelectorAll('.plan-shortcuts button[title="Link SharePoint project plan"]').length,1);
  const edit=h.d.querySelectorAll('summary button[title="Edit workplan"]');
  assert.equal(edit.length,1);
  assert.equal(edit[0].parentElement.firstElementChild,edit[0]);
  assert.equal(edit[0].closest('details').open,false);
  assert.equal(button(h.d,'Link project plan'),undefined);
  assert.equal(button(h.d,'Edit workplan'),undefined);
  click(h.w,edit[0]);
  await until(()=>h.d.querySelector('#workplan-progress-title'));
  assert.equal(edit[0].closest('details').open,false);
  click(h.w,button(h.d.querySelector('[role="dialog"]'),'Cancel'));
  await until(()=>!h.d.querySelector('[role="dialog"]'));
  click(h.w,h.d.querySelector('.plan-shortcuts button[title="Link SharePoint project plan"]'));
  await until(()=>field(h.d,'SharePoint link'));
  const url='https://hdc.sharepoint.com/:w:/s/CR/Revenue?e=abc&x=1';
  change(h.w,field(h.d,'SharePoint link'),url);
  submit(h.w,h.d.querySelector('[role="dialog"] form'));
  await until(()=>h.d.querySelector('summary .plan-sharepoint'));
  const shortcut=h.d.querySelector('summary .plan-sharepoint');
  assert.equal(shortcut.closest('details').dataset.tactic,target.id);
  assert.equal(shortcut.href,url);assert.equal(shortcut.target,'_blank');
  assert.equal(saved.projectLinks.length,2);assert.equal(saved.projectLinks[1].title,'Revenue strategy');
  assert.equal('title' in saved,false);assert.equal('ownerIds' in saved,false);
 }finally{h.close();}
});

test('shared workspaces follow personal cards on panel two and open KPI details there',async()=>{
 const metric={id:'cash',name:'Cash KPI',planned:true,unit:'days',aggregation:'latest',ownerDepartments:['Finance'],signals:[]};
 const h=await mount('Workplans',{
  workplans:async()=>({tactics:[],sharedWorkspaces:[{id:'team',title:'Shared finance',metricIds:['cash']}]}),
  scorecards:async()=>({metrics:[metric],observations:[]}),
  oltWorkspace:async()=>({canEdit:true,workspaces:[{id:'mine',title:'Personal finance',metricIds:[],revision:1}]})
 });
 try{
  await until(()=>h.d.querySelector('.workplan-filters'));
  assert.doesNotMatch(h.d.querySelector('[data-deck-panel="0"]').textContent,/Shared workspaces/);
  click(h.w,h.d.querySelector('[data-deck-next]'));
  await until(()=>h.d.querySelector('.is-active .shared-workspaces'));
  const shared=h.d.querySelector('.is-active .shared-workspaces');
  assert.ok(h.d.querySelector('[data-workspace-id="mine"]').compareDocumentPosition(shared) & h.w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(shared.open,false);
  click(h.w,shared.querySelector('summary'));click(h.w,button(shared,'Cash KPI'));
  await until(()=>h.d.querySelector('.scorecard-drawer'));
  assert.match(h.d.querySelector('.scorecard-drawer').textContent,/Cash KPI/);
 }finally{h.close();}
});

test('department work stays together before assignments, linked KPIs and other work', async () => {
 const rows = structuredClone(tactics.slice(0, 8));
 const departments = ['Community Relations','Finance','Finance','Operations','Human Resources','Resident Services','Development','Finance'];
 rows.forEach((row, index) => {
  row.department = departments[index];
  row.objectiveId = index === 7 ? '1' : String(index);
  row.ownerIds = [3, 7].includes(index) ? ['other','me'] : [];
  row.metricIds = index === 4 ? ['managed'] : index === 5 ? ['reported'] : [];
  row.kpiOwners = index === 2 ? [{userId:'me',metricId:'reported'}] : [];
  row.canEdit = true;
 });
 const store = {
  workplans: async () => ({tactics:rows,headDepartments:['Development']}),
  scorecards: async () => ({metrics:[]}),
 };
 const access = {userId:'me',department:'Finance',departments:['Finance','Community Relations'],managedMetricIds:['managed']};
 const h = await mount('Workplans',store,{access});
 try {
  await until(()=>h.d.querySelector('[data-tactic]'));
  const cards = [...h.d.querySelectorAll('[data-tactic]')];
  assert.deepEqual(cards.map(c=>c.dataset.tactic),[7,1,2,6,3,4,5,0].map(i=>rows[i].id));
  assert.equal(cards[0].closest('section'),cards[1].closest('section'));
  assert.doesNotMatch(h.d.body.textContent,/Assigned to me|My department|Connected to my work|Other departments/i);
 } finally {h.close();}
});
