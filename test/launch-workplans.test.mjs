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
  const card=h.d.querySelector('[data-tactic="2027-red-tactic-02"]');click(h.w,card.querySelector('summary'));click(h.w,button(card,'Update tactic progress'));await until(()=>h.d.querySelector('[role="dialog"] textarea'));
  change(h.w,h.d.querySelector('[role="dialog"] textarea'),'Options reviewed');change(h.w,h.d.querySelector('[role="dialog"] select'),'On track');click(h.w,h.d.querySelector('[role="dialog"] input[type="checkbox"]'));submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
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


test('workspace navigation and direct routes follow ELT/OLT membership, with both available to Admin',async()=>{
 for(const [roles,admin,elt,olt] of [[['elt'],false,true,false],[['olt'],false,false,true],[['elt','olt'],false,true,true],[['staff'],false,false,false],[[],true,true,true]]) {
  const calls=[];const board={metrics:[],observations:[],canEdit:true,workspaces:[]};
  const store=basicStore({access:async()=>({roles,admin,metrics:true,scorecards:true,weekly:true,leadership:true}),eltWorkspace:async()=>{calls.push('elt');return board;},oltWorkspace:async()=>{calls.push('olt');return board;}});
  const forbidden=!elt?'#leadership':!olt?'#olt':'#strategic';
  const h=await mount('App',store,{},forbidden);
  try{await until(()=>h.d.querySelector('.main-navigation'));
   assert.equal(!!h.d.querySelector('.main-navigation [data-surface="leadership"]'),elt,roles.join(','));
   assert.equal(!!h.d.querySelector('.main-navigation [data-surface="olt"]'),olt,roles.join(','));
   if(forbidden!=='#strategic'){await until(()=>h.w.location.hash==='#strategic');assert.equal(calls.length,0);}
   assert.ok(h.d.querySelector('.account .account-actions .sign-out'));
  }finally{h.close();}
 }
});
