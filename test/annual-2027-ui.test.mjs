import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, until, change, click, submit, button, reportMonth } from './react-workspace-helpers.mjs';
import { annual2027Metrics, configuration2027 } from '../src/features/scorecards/annual2027.js';
import { formulaResult } from '../src/features/scorecards/kpiMethods.js';
function fixture() {
 const metrics=annual2027Metrics.map(m=>({...m,department:m.relatedDepartment,planned:true,methods:[{id:m.id+'-v1',metric_id:m.id,state:'published',version:1,revision:1,effective_from:'2027-01-01',configuration:configuration2027(m,'annual')}]}));
 const departments=[...new Set(metrics.flatMap(m=>m.ownerDepartments))];
 const data={year:2027,metrics,departments,annualObjectives:[{id:'annual',title:'Annual objective'}],strategicObjectives:[],observations:[]};
 const context={managedMetricIds:metrics.map(m=>m.id),departments:['Finance'],metricDefinitions:metrics,contributionCategories:[],metricPermissions:metrics.map(m=>({metricId:m.id,department:'Finance',canWrite:true}))};
 const saved=[];
 const store={scorecards:async()=>structuredClone(data),context:async()=>context,list:async()=>saved,save:async p=>{saved.push({...p,revision:1,label:metrics.find(m=>m.id===p.metricId).name,input_values:p.inputValues});const m=metrics.find(m=>m.id===p.metricId);data.observations.push({...p,value:formulaResult(m,p.inputValues && m.formula==='weighted_blend'?p.inputValues:{value:p.value}),methodVersionId:m.id+'-v1',kind:'result'});}};
 return {metrics,data,context,saved,store};
}
test('2027 scorecard retains domains, filters scopes and saves a weighted result inside its drawer',async()=>{
 const f=fixture(),h=await mount('KpiScorecards',f.store,{kind:'annual',access:{admin:true,metrics:true}});
 try {
  await until(()=>h.d.querySelector('[data-measure="resident-services-2"]'));
  reportMonth(h,'2027-01');
  await until(()=>h.d.querySelector('[data-measure="ops-priorities-on-track"]'));
  assert.equal(h.d.querySelectorAll('.scorecard-group').length,10);
  assert.equal(h.d.querySelector('[data-measure="human-resources-5"]'),null);
  click(h.w,h.d.querySelector('[aria-label="Filter scorecard"]'));
  change(h.w,h.d.querySelector('[name="scorecardScope"]'),'');
  click(h.w,button(h.d,'Done'));
  await until(()=>h.d.querySelector('[data-measure="human-resources-5"]'));
  assert.match(h.d.querySelector('[data-measure="human-resources-5"]').textContent,/Tracking only/);
  click(h.w,h.d.querySelector('[data-measure="resident-services-2"]'));
  await until(()=>button(h.d,'Record progress'));
  click(h.w,button(h.d,'Record progress'));
  for(const [key,value] of Object.entries({stability:99,tenure:60,positiveMoves:80,satisfaction:90}))change(h.w,h.d.querySelector(`[name="component-${key}"]`),value);
  assert.match(h.d.querySelector('#scorecard-progress-form').textContent,/84.9%/);
  submit(h.w,h.d.querySelector('#scorecard-progress-form'));
  await until(()=>!h.d.querySelector('#scorecard-progress-form'));
  assert.equal(f.saved.length,1);
  assert.equal(f.saved[0].value,84.9);
  assert.equal(f.saved[0].inputValues.tenure,'60');
  assert.match(h.d.querySelector('[data-measure="resident-services-2"]').textContent,/84.9%/);
  assert.ok(button(h.d,'Record progress'));
 } finally {h.close();}
});
test('the reporting picker selects 2027 definitions and correction restores component inputs',async()=>{
 const f=fixture();
 f.saved.push({id:'entry',metricId:'resident-services-2',department:'Finance',label:'Resident experience score',revision:1,period:'2027-02',observedOn:'2027-02-14',value:84.9,description:'',input_values:{stability:99,tenure:60,positiveMoves:80,satisfaction:90}});
 const h=await mount('MetricEntry',f.store);
 try {
  await until(()=>button(h.d,'Correct entry'));
  click(h.w,button(h.d,'Correct entry'));
  await until(()=>h.d.querySelector('[name="metric"]').value==='Resident experience score');
  assert.equal(h.d.querySelector('[name="metric"]').value,'Resident experience score');
  assert.equal(h.d.querySelector('[name="component-tenure"]').value,'60');
  assert.match(h.d.querySelector('#metric-entry').textContent,/84.9%/);
  click(h.w,button(h.d,'Cancel correction'));
  assert.equal(h.d.querySelector('[name="component-tenure"]').value,'');
 } finally {h.close();}
});
