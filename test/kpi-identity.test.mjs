import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,click,change,button,reportMonth,submit} from './react-workspace-helpers.mjs';
import {canonicalKpiId,kpiAliases} from '../src/features/scorecards/kpiIdentity.js';
import {annual2027Metrics} from '../src/features/scorecards/annual2027.js';
import {scorecardGroups,additionalAnnualMeasures} from '../src/features/scorecards/scorecardGroups.js';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
test('annual reporting opens in the current year through today and offers the current quarter',async()=>{
 const requests=[],h=await mount('KpiScorecards',{scorecardRange:async(start,end)=>{requests.push([start,end]);return {metrics:[],observations:[]};}},{kind:'annual'});
 try{await until(()=>h.d.querySelectorAll('input[type="date"]').length===2);const date=today(),dates=h.d.querySelectorAll('input[type="date"]');assert.equal(dates[0].value,date.slice(0,4)+'-01-01');assert.equal(dates[1].value,date);assert.deepEqual(requests[0],[date.slice(0,4)+'-01-01',date]);click(h.w,button(h.d,'This quarter'));assert.equal(dates[0].value,date.slice(0,4)+'-'+String(Math.floor((Number(date.slice(5,7))-1)/3)*3+1).padStart(2,'0')+'-01');reportMonth(h,'2027-01');assert.equal(dates[1].value,'2027-01-31');click(h.w,button(h.d,'This year'));assert.equal(dates[1].value,date);}finally{h.close();}
});
test('the same canonical KPI appears once in each annual view while dates retain their own definition',()=>{
 assert.equal(canonicalKpiId('hr-employee-satisfaction'),'human-resources-1');assert.equal(annual2027Metrics.filter(m=>m.id==='human-resources-1').length,1);assert.equal(annual2027Metrics.some(m=>kpiAliases[m.id]),false);
 const metrics=[{id:'resident-services-4',name:'Utilization',unit:'percent',domain:'Resident Impact',planned:true},{id:'resident-services-7',name:'Connection rate',unit:'percent',domain:'Resident Impact',planned:true}];const items=scorecardGroups({kind:'annual',data:{},metrics,observations:[],month:'2026-11'}).flatMap(g=>g.items);for(const metric of metrics){assert.equal(items.filter(i=>i.metric.id===metric.id).length,1);assert.equal(additionalAnnualMeasures(metrics,[],'2026-11').some(i=>i.metric.id===metric.id),false);}
});
test('planning chooses the requested year even when an older-year method has a larger version number',async()=>{
 const cfg=year=>({name:'Shared KPI',year,startsOn:'2026-01-01',effectiveFrom:year+'-01-01',unit:'percent',ownerDepartments:[],inputLabels:{value:'Result'},formula:'reported',aggregation:'latest',scope:'enterprise',visualization:'line'});
 const data=year=>({year,departments:[],annualObjectives:[],metrics:[{id:'shared',name:'Shared KPI',methods:[{id:'old',state:'published',version:3,effective_from:'2026-01-01',configuration:cfg(2026)},{id:'future',state:'published',version:2,effective_from:'2027-01-01',configuration:cfg(2027)}]}]});
 const h=await mount('KpiPlanning',{kpiCatalog:async year=>data(year),kpiEvidence:async()=>({totalEntries:0,observations:[]})});try{await until(()=>h.d.querySelector('[name="planningYear"]'));change(h.w,h.d.querySelector('[name="planningYear"]'),'2027');await until(()=>h.d.querySelector('.planning-overview').textContent.includes('2027'));change(h.w,h.d.querySelector('[name="planningKpi"]'),'Shared');await until(()=>h.d.querySelector('[role="option"]'));click(h.w,h.d.querySelector('[role="option"]'));assert.match(h.d.querySelector('#kpi-editing-status').textContent,/Published version 2/);assert.equal(button(h.d,'Unlock editing').disabled,false);}finally{h.close();}
});


test('missing target and result links repair the selected KPI and year in place',async()=>{
 const date=today(),month=date.slice(0,7),metric={id:'finance-1',name:'Days cash',planned:true,domain:'Financial Health',scope:'enterprise',unit:'days',aggregation:'latest',reportingMode:'snapshot',ownerDepartments:['Finance'],target:null};
 const data={metrics:[metric],observations:[]},saved=[];let fail=true;
 const context={admin:false,managedMetricIds:['finance-1'],departments:['Finance'],metricDefinitions:[metric],metricPermissions:[{metricId:metric.id,department:'Finance',canWrite:true}],writableDepartments:['Finance'],contributionCategories:[]};
 const h=await mount('KpiScorecards',{scorecardRange:async()=>structuredClone(data),context:async()=>structuredClone(context),saveAnnualTarget:async p=>{if(fail)throw Error('Target could not save');saved.push(p);metric.annualTargets=[{effectiveMonth:p.effectiveMonth,target:{value:p.value,operator:p.operator},revision:1}];},save:async p=>{saved.push(p);data.observations.push({...p,kind:'result'});}},{kind:'annual',access:{admin:true,metrics:true}});
 try{
  await until(()=>h.d.querySelector('[data-measure="finance-1"]'));assert.match(h.d.querySelector('[data-measure="finance-1"]').textContent,/Target not set.*Result not reported.*View details/);
  click(h.w,h.d.querySelector('[data-measure="finance-1"]'));await until(()=>button(h.d,'Set target'));click(h.w,button(h.d,'Set target'));await until(()=>h.d.querySelector('[name="annualTarget"]'));
  change(h.w,h.d.querySelector('[name="annualTarget"]'),'0');submit(h.w,h.d.querySelector('#annual-target-form'));await until(()=>h.d.body.textContent.includes('Target could not save'));assert.equal(h.d.querySelector('[name="annualTarget"]').value,'0');
  fail=false;submit(h.w,h.d.querySelector('#annual-target-form'));await until(()=>!h.d.querySelector('#annual-target-form'),h.d.querySelector('.kpi-repair').textContent);assert.equal(saved[0].metricId,'finance-1');assert.equal(saved[0].effectiveMonth,month+'-01');assert.equal(saved[0].value,0);assert.doesNotMatch(h.d.querySelector('.kpi-repair-needs').textContent,/Target not set/);
  await new Promise(resolve=>setTimeout(resolve,30));click(h.w,button(h.d,'Record progress'));await until(()=>h.d.querySelector('[name="observedOn"]'),h.d.querySelector('.kpi-repair').textContent);assert.equal(h.d.querySelector('[name="observedOn"]').value,date);change(h.w,h.d.querySelector('[name="value"]'),'0');submit(h.w,h.d.querySelector('#scorecard-progress-form'));await until(()=>!h.d.querySelector('#scorecard-progress-form'));assert.equal(saved[1].observedOn,date);assert.equal(h.d.querySelector('.kpi-repair-needs'),null);assert.match(h.d.querySelector('.kpi-detail > .badge').textContent,/On track/);
 }finally{h.close();}
});

test('setup link opens the same 2026 KPI and unlocks its 2026 rules alongside preserved 2027 rules',async()=>{
 const cfg=year=>({name:'Days cash',year,startsOn:'2026-01-01',effectiveFrom:year+'-01-01',definition:'Cash coverage',sourceNote:'Finance report',unit:'days',ownerDepartments:['Finance'],annualObjectiveId:'goal'+year,inputLabels:{value:'Days'},formula:'reported',aggregation:'latest',scope:'enterprise',visualization:'line'});
 const methods=[{id:'old',state:'published',version:3,effective_from:'2026-01-01',configuration:cfg(2026)},{id:'future',state:'published',version:2,effective_from:'2027-01-01',configuration:cfg(2027)}];
 const metric={id:'finance-1',name:'Days cash',planned:false,unit:'days',methods},catalog={year:2026,departments:['Finance'],annualObjectives:[{id:'goal2026',title:'Cash',strategic_objective_id:'strategy'}],metrics:[metric],relationships:[]},requests=[],unlocked=[];
 const h=await mount('KpiScorecards',{scorecardRange:async()=>({metrics:[{...metric,methods:[]}],observations:[]}),context:async()=>({admin:false,managedMetricIds:['finance-1']}),kpiCatalog:async year=>{requests.push(year);return structuredClone(catalog);},kpiEvidence:async()=>({totalEntries:0,observations:[]}),unlockKpi:async p=>{unlocked.push(p);methods.push({id:'draft',state:'draft',version:4,revision:1,configuration:cfg(2026)});}},{kind:'annual',access:{admin:true,metrics:true}});
 try{
  await until(()=>h.d.querySelector('[data-measure="finance-1"]'));reportMonth(h,'2026-11');click(h.w,h.d.querySelector('[data-measure="finance-1"]'));await until(()=>button(h.d,'Complete reporting setup'));click(h.w,button(h.d,'Complete reporting setup'));await until(()=>button(h.d,'Unlock editing'));assert.equal(h.d.querySelector('[name="planningYear"]').value,'2026');assert.equal(h.d.querySelector('[name="kpiName"]').value,'Days cash');assert.equal(requests[0],2026);click(h.w,button(h.d,'Unlock editing'));await until(()=>h.d.querySelector('#kpi-editing-status').textContent.includes('Unlocked'));assert.equal(unlocked[0].publishedVersionId,'old');assert.equal(methods.find(m=>m.id==='future').configuration.year,2027);
  change(h.w,h.d.querySelector('[name="definition"]'),'Updated cash definition');h.w.confirm=()=>false;click(h.w,button(h.d,'Return to KPI details'));assert.ok(h.d.querySelector('#kpi-planning-form'),'Unsaved changes remain protected');
 }finally{h.close();}
});

test('missing details explain required access and offer no write controls in a read-only session',async()=>{
 const metric={id:'finance-1',name:'Days cash',planned:true,unit:'days',target:null};
 const h=await mount('KpiScorecards',{scorecardRange:async()=>({metrics:[metric],observations:[]}),workspaceSession:()=>({allowWrites:false}),context:async()=>({admin:true,metricPermissions:[{metricId:metric.id,canWrite:true,department:'Finance'}]}),saveAnnualTarget:async()=>assert.fail('read only'),kpiCatalog:async()=>assert.fail('read only')},{kind:'annual',access:{admin:true,metrics:true}});
 try{await until(()=>h.d.querySelector('[data-measure="finance-1"]'));click(h.w,h.d.querySelector('[data-measure="finance-1"]'));await until(()=>h.d.querySelector('.kpi-repair-needs'));assert.match(h.d.querySelector('.kpi-repair-needs').textContent,/Viewing only/);assert.equal(button(h.d,'Set target'),undefined);assert.equal(button(h.d,'Record progress'),undefined);assert.equal(button(h.d,'Edit '+today().slice(0,4)+' KPI setup'),undefined);}finally{h.close();}
});
