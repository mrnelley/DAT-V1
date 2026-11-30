import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,click,change,submit,button} from './react-workspace-helpers.mjs';
const definitions=[{id:'cash',name:'Days cash',planned:true,unit:'days',aggregation:'latest',reportingMode:'snapshot',year:2027,target:{value:100,operator:'gte'},ownerDepartments:['Finance']},{id:'retention',name:'Employee retention',planned:true,unit:'percent',aggregation:'latest',reportingMode:'snapshot',year:2027,target:{value:75,operator:'gte'},ownerDepartments:['Human Resources']}];
test('quick updates retain date, save through reporting, refresh signals and advance to the next KPI',async()=>{
 const data={metrics:definitions,observations:[]},saved=[];let failing=true;
 const h=await mount('KpiUpdates',{scorecards:async()=>structuredClone(data),context:async()=>({departments:['Finance','Human Resources'],metricDefinitions:definitions,writableDepartments:['Finance','Human Resources'],contributionCategories:[]}),save:async p=>{if(failing)throw Error('Connection interrupted');saved.push(p);data.observations.push({...p,kind:'result'});}});
 try{await until(()=>h.d.querySelector('.kpi-update-row'));change(h.w,h.d.querySelector('input[type="date"]'),'2027-02-16');await until(()=>h.d.querySelector('.kpi-update-row'));assert.equal(h.d.querySelector('#quick-kpi-form'),null);click(h.w,h.d.querySelector('.kpi-update-row'));await until(()=>h.d.querySelector('#quick-kpi-form'));change(h.w,h.d.querySelector('[name="value"]'),'112');submit(h.w,h.d.querySelector('#quick-kpi-form'));await until(()=>h.d.body.textContent.includes('Connection interrupted'));assert.equal(h.d.querySelector('[name="value"]').value,'112');failing=false;submit(h.w,h.d.querySelector('#quick-kpi-form'));await until(()=>h.d.querySelector('#quick-kpi-editor h4')?.textContent==='Employee retention');assert.equal(saved[0].observedOn,'2027-02-16');assert.equal(saved[0].department,'Finance');assert.match(h.d.querySelector('.kpi-update-row').textContent,/112 days/);assert.match(h.d.querySelector('.kpi-update-row').textContent,/On track/);assert.equal(h.d.querySelector('[name="value"]').value,'');}finally{h.close();}
});
test('drawer visuals use actual percentage gauges and preserve missing periods in the dated table',async()=>{
 const series=[{period:'2027-01',value:70},{period:'2027-02',value:null},{period:'2027-03',value:80}];
 const h=await mount('KpiChart',{}, {metric:{name:'Retention',unit:'percent',visualization:'progress',target:{value:75,operator:'gte'}},series});
 try{assert.ok(h.d.querySelector('.kpi-gauge'));assert.match(h.d.querySelector('.gauge-value').textContent,/80%/);assert.match(h.d.querySelector('table').textContent,/Not reported/);assert.match(h.d.querySelector('svg').getAttribute('aria-label'),/goal At least 75%/);}finally{h.close();}
 const p=await mount('KpiChart',{}, {metric:{name:'Units created',unit:'units',visualization:'bar'},series});
 try{assert.equal(p.d.querySelectorAll('svg rect').length,2);assert.equal(p.d.querySelectorAll('svg g[tabindex="0"]').length,2);assert.ok(p.d.querySelector('svg').getAttribute('aria-label').includes('columns'));}finally{p.close();}
});


test('quick baselines preserve results, dates and mode while saving zero and advancing',async()=>{
 const data={metrics:structuredClone(definitions),observations:[]},saved=[];
 const h=await mount('KpiUpdates',{scorecards:async()=>structuredClone(data),context:async()=>({departments:['Finance'],metricDefinitions:definitions,writableDepartments:['Finance']}),baselineContext:async()=>({canWrite:true,baselines:[]}),saveBaseline:async p=>{saved.push(p);data.metrics.find(m=>m.id===p.metricId).baselines=[{value:p.value,date:p.date}];},save:async()=>assert.fail('A baseline must not create a result')});
 try{
  await until(()=>h.d.querySelector('.kpi-update-row'));
  change(h.w,h.d.querySelector('input[type="date"]'),'2027-02-16');
  await until(()=>h.d.querySelector('.kpi-update-row'));
  click(h.w,button(h.d,'Baseline'));click(h.w,h.d.querySelector('.kpi-update-row'));
  await until(()=>h.d.querySelector('[name="baselineValue"]'));
  change(h.w,h.d.querySelector('[name="baselineValue"]'),'0');
  change(h.w,h.d.querySelector('[name="baselineNote"]'),'Starting point');
  h.w.confirm=()=>false;click(h.w,button(h.d,'Result'));
  assert.ok(h.d.querySelector('#quick-baseline-form'),'Unsaved baseline cannot be discarded silently');
  submit(h.w,h.d.querySelector('#quick-baseline-form'));
  await until(()=>h.d.querySelector('#quick-kpi-editor h4')?.textContent==='Employee retention' && h.d.querySelector('[name="baselineValue"]'));
  assert.deepEqual(structuredClone(saved),[{metricId:'cash',date:'2027-02-16',value:0,note:'Starting point',expectedRevision:0}]);
  assert.equal(h.d.querySelector('input[type="date"]').value,'2027-02-16');
  assert.equal(h.d.querySelector('[name="baselineValue"]').value,'');
  assert.match(h.d.querySelector('.kpi-update-row').textContent,/0 days.*Awaiting assessment/);
  assert.equal(data.observations.length,0);
 }finally{h.close();}
});

test('baseline corrections retain revision and inputs after failure; refresh retry never saves twice',async()=>{
 let saveFails=true,refreshFails=false,attempts=0,requests=[];
 const h=await mount('KpiUpdates',{scorecards:async()=>{if(refreshFails)throw Error('Offline');return {metrics:definitions,observations:[]};},context:async()=>({departments:['Finance'],metricDefinitions:definitions}),baselineContext:async()=>({canWrite:true,baselines:[{effective_on:'2027-02-16',value:73,note:'Original',revision:4}]}),saveBaseline:async p=>{attempts++;requests.push(p);if(saveFails)throw Error('The baseline changed. Reopen it before saving.');refreshFails=true;}});
 try{
  await until(()=>h.d.querySelector('.kpi-update-row'));change(h.w,h.d.querySelector('input[type="date"]'),'2027-02-16');
  await until(()=>h.d.querySelector('.kpi-update-row'));click(h.w,button(h.d,'Baseline'));click(h.w,h.d.querySelector('.kpi-update-row'));
  await until(()=>h.d.querySelector('[name="baselineValue"]'));
  assert.equal(h.d.querySelector('[name="baselineValue"]').value,'73');
  change(h.w,h.d.querySelector('[name="baselineValue"]'),'74');submit(h.w,h.d.querySelector('#quick-baseline-form'));
  await until(()=>h.d.body.textContent.includes('The baseline changed.'));
  assert.equal(h.d.querySelector('[name="baselineValue"]').value,'74');assert.equal(requests[0].expectedRevision,4);
  saveFails=false;submit(h.w,h.d.querySelector('#quick-baseline-form'));
  await until(()=>h.d.body.textContent.includes('Baseline saved, but the scorecard could not refresh.'));
  assert.equal(h.d.querySelector('#quick-baseline-form fieldset').disabled,true);
  refreshFails=false;click(h.w,button(h.d,'Refresh scorecard'));
  await until(()=>h.d.querySelector('#quick-kpi-editor h4')?.textContent==='Employee retention');
  assert.equal(attempts,2);assert.equal(requests[1].expectedRevision,4);
 }finally{h.close();}
});

test('quick baseline controls respect baseline reporting access',async()=>{
 const h=await mount('KpiUpdates',{scorecards:async()=>({metrics:definitions,observations:[]}),context:async()=>({departments:[],metricDefinitions:definitions}),baselineContext:async()=>({canWrite:false,baselines:[]}),saveBaseline:async()=>assert.fail('Read-only access cannot save')});
 try{await until(()=>h.d.querySelector('.kpi-update-row'));click(h.w,button(h.d,'Baseline'));click(h.w,h.d.querySelector('.kpi-update-row'));await until(()=>h.d.querySelector('#quick-baseline-form'));assert.equal(h.d.querySelector('#quick-baseline-form fieldset').disabled,true);submit(h.w,h.d.querySelector('#quick-baseline-form'));assert.match(h.d.body.textContent,/Reporting access is required/);}finally{h.close();}
});
