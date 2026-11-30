import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,click,change,submit,button,weeklyFixture} from './react-workspace-helpers.mjs';
function fixture(canEdit=true) {
 const data={metrics:[{id:'cash',name:'Days cash',planned:true,unit:'days',aggregation:'latest',target:{value:100,operator:'gte'},ownerDepartments:['Finance']},{id:'retention',name:'Employee retention',planned:true,unit:'percent',aggregation:'latest',target:{value:75,operator:'gte'},ownerDepartments:['Human Resources']}],observations:[{id:'reading',metricId:'cash',period:'2026-11',observedOn:'2026-11-15',value:110,kind:'result'}],canEdit,quarterStart:'2026-10-01',quarterLabel:'Q4 2026',theme:{title:'Room to thrive',revision:1},workspaces:[{id:'one',title:'Financial focus',revision:1,metricIds:['cash']},{id:'two',title:'People',revision:1,metricIds:[]}]};
 const calls=[];
 const store={scorecards:async()=>structuredClone(data),eltWorkspace:async()=>structuredClone(data),saveEltWorkspace:async p=>{calls.push(p);if(p.action==='delete')data.workspaces=data.workspaces.filter(w=>w.id!==p.workspaceId);if(p.action==='create')data.workspaces.push({id:p.id,title:p.title,revision:1,metricIds:[]});if(p.action==='rename'){const w=data.workspaces.find(w=>w.id===p.workspaceId);w.title=p.title;w.revision++;}if(p.action==='addMetric'){const w=data.workspaces.find(w=>w.id===p.workspaceId);w.metricIds=[...new Set([...w.metricIds,p.metricId])];}if(p.action==='removeMetric'){const w=data.workspaces.find(w=>w.id===p.workspaceId);w.metricIds=w.metricIds.filter(id=>id!==p.metricId);}if(p.action==='theme')data.theme={title:p.title,revision:2};}};
 return {data,calls,store};
}
test('ELT creates titled workspaces, edits in place, copies shared KPIs and recalculates signals',async()=>{
 const f=fixture(),h=await mount('EltWorkspace',f.store);
 try{
  await until(()=>h.d.querySelector('.elt-title-button'));
  const month=h.d.querySelector('input[type="month"]');change(h.w,month,'2026-11');
  await until(()=>h.d.querySelector('.elt-workspace .scorecard-status.good'));
  assert.equal(h.d.querySelector('.hero [aria-label="Create workspace"]'),null);
  assert.ok(h.d.querySelector('.elt-workspaces-heading [aria-label="Create workspace"]'));
  click(h.w,h.d.querySelector('[aria-label="Create workspace"]'));
  await until(()=>h.d.querySelector('[role="dialog"] input'));
  change(h.w,h.d.querySelector('[role="dialog"] input'),'Talent focus');submit(h.w,h.d.querySelector('[role="dialog"] form'));
  await until(()=>h.d.querySelectorAll('.elt-workspace').length===3);
  click(h.w,h.d.querySelector('.elt-title-button'));
  change(h.w,h.d.querySelector('.elt-title-editor input'),'Resilience');submit(h.w,h.d.querySelector('.elt-title-editor'));
  await until(()=>h.d.querySelector('.elt-title-button')?.textContent.includes('Resilience'));
  click(h.w,button(h.d,'Add to workspace'));
  await until(()=>h.d.querySelector('[role="dialog"] select'));
  change(h.w,h.d.querySelector('[role="dialog"] select'),'two');submit(h.w,h.d.querySelector('[role="dialog"] form'));
  await until(()=>h.d.querySelectorAll('[data-measure="cash"]').length===2);
  assert.equal(h.d.querySelectorAll('.elt-workspace .scorecard-status.good').length,2);
  assert.equal(f.data.observations.length,1);
  // A fresh API response changes both cards' signals from the same history.
  f.data.observations[0].value=1;h.w.dispatchEvent(new h.w.Event('focus'));
  await until(()=>h.d.querySelectorAll('.elt-workspace .scorecard-status.watch').length===2);
  click(h.w,h.d.querySelector('[aria-label="Remove Days cash from Resilience"]'));await until(()=>button(h.d,'Remove from workspace'));assert.ok(button(h.d,'Remove from workspace').disabled);click(h.w,h.d.querySelector('[role="dialog"] input[type="checkbox"]'));click(h.w,button(h.d,'Remove from workspace'));
  await until(()=>h.d.querySelectorAll('[data-measure="cash"]').length===1);
  assert.equal(f.data.observations.length,1);
  assert.ok(h.d.querySelector('.elt-workspace .scorecard-status.pending'));
 }finally{h.close();}
});
test('ELT theme edits save; read-only users cannot change cards or themes',async()=>{
 const f=fixture(),h=await mount('EltWorkspace',f.store);
 try{await until(()=>button(h.d,'Edit theme'));click(h.w,button(h.d,'Edit theme'));await until(()=>h.d.querySelector('[role="dialog"] input'));change(h.w,h.d.querySelector('[role="dialog"] input'),'Focus on people');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>h.d.querySelector('.elt-theme h3').textContent==='Focus on people');assert.equal(f.calls[0].expectedRevision,1);}finally{h.close();}
 const r=await mount('EltWorkspace',fixture(false).store);
 try{await until(()=>r.d.querySelector('.elt-workspace'));assert.equal(r.d.querySelector('[aria-label="Create workspace"]'),null);assert.equal(button(r.d,'Edit theme'),undefined);assert.equal(r.d.querySelector('.elt-title-button'),null);assert.equal(r.d.querySelector('[draggable="true"]'),null);}finally{r.close();}
});
test('weekly card opens progress modal, infers reporting context, preserves failed entry and closes on success',async()=>{
 const data=weeklyFixture();data.quarterlyTheme={title:'Room to thrive',quarterLabel:'Q3 2026'};data.kpis=[{id:'cash',name:'Days cash',scope:'enterprise'}];
 const entry={id:'priority',title:'Improve reserves',desiredResult:'More cash',kpiIds:['cash'],tasks:[],status:'good'};
 data.records=[{positionId:'finance',revision:1,submitted:{entries:[entry]},draft:{entries:[entry]},submittedRevision:1}];
 let fail=true;const saved=[];
 const store={weekly:async()=>data,eltWorkspace:async()=>({theme:{title:'Room to thrive'},quarterLabel:'Q3 2026'}),context:async()=>({departments:['Finance'],metricDefinitions:[{id:'cash',name:'Days cash',unit:'days',ownerDepartments:['Finance']}],writableDepartments:['Finance'],contributionCategories:[]}),save:async p=>{if(fail)throw Error('Connection failed');saved.push(p);}};
 const h=await mount('Weekly',store);
 try{await until(()=>button(h.d,'Record KPI progress'));click(h.w,button(h.d,'Record KPI progress'));await until(()=>h.d.querySelector('[role="dialog"] [name="value"]'));
  assert.equal(h.d.querySelector('[role="dialog"] [name="department"]'),null);assert.equal(h.d.querySelector('[role="dialog"] [name="period"]'),null);
  change(h.w,h.d.querySelector('[name="value"]'),'110');change(h.w,h.d.querySelector('[name="description"]'),'Reported cash');submit(h.w,h.d.querySelector('#weekly-kpi-entry'));
  await until(()=>h.d.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('Compass admin'));
  assert.equal(h.d.querySelector('[name="value"]').value,'110');fail=false;submit(h.w,h.d.querySelector('#weekly-kpi-entry'));
  await until(()=>!h.d.querySelector('[role="dialog"]'));
  assert.equal(saved[0].period,'2026-09');assert.equal(saved[0].department,'Finance');assert.equal(saved[0].priorityId,'priority');
  click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>h.d.querySelector('.weekly-hero h2')?.textContent==='Room to thrive');
 }finally{h.close();}
});

for(const kind of ['leadership','olt'])test(kind+' workspace trash requires confirmation and preserves KPI results',async()=>{
 const f=fixture();f.store.oltWorkspace=f.store.eltWorkspace;f.store.saveOltWorkspace=f.store.saveEltWorkspace;
 const h=await mount('EltWorkspace',f.store,{kind});
 try{await until(()=>h.d.querySelector('[aria-label="Delete Financial focus workspace"]'));click(h.w,h.d.querySelector('[aria-label="Delete Financial focus workspace"]'));await until(()=>button(h.d,'Delete workspace'));assert.ok(button(h.d,'Delete workspace').disabled);click(h.w,button(h.d,'Keep it'));assert.equal(f.calls.length,0);click(h.w,h.d.querySelector('[aria-label="Delete Financial focus workspace"]'));await until(()=>button(h.d,'Delete workspace'));click(h.w,h.d.querySelector('[role="dialog"] input[type="checkbox"]'));click(h.w,button(h.d,'Delete workspace'));await until(()=>h.d.querySelectorAll('.elt-workspace').length===1);assert.equal(f.data.observations.length,1);assert.equal(f.calls[0].expectedRevision,1);}finally{h.close();}
});
