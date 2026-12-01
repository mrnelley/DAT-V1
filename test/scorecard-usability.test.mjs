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
  assert.match(h.d.querySelector('.kpi-update-row').textContent,/0 days.*Only a baseline recorded/);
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


test('department head quick entry shows KPIs before their planned year and corrects records across years',async()=>{
 const cfg={name:'Employee satisfaction',unit:'percent',formula:'reported',aggregation:'latest',reportingMode:'snapshot',year:2027,startsOn:'2027-01-01',annualObjectiveId:'annual',ownerDepartments:['Human Resources'],inputLabels:{value:'Reported percentage'}};
 const metrics=[{id:'satisfaction',name:cfg.name,methods:[{id:'rules',state:'published',version:1,effective_from:'2027-01-01',configuration:cfg}]}];
 const entries=[{id:'original',metricId:'satisfaction',method_version_id:'rules',label:cfg.name,department:'Human Resources',period:'2018-02',observedOn:'2018-02-10',value:72,revision:3,description:'Historical survey',contributionKind:'result'}],saved=[];
 const h=await mount('KpiUpdates',{scorecards:async()=>({metrics,observations:[]}),context:async()=>({admin:false,managedMetricIds:['satisfaction'],userId:'head',departments:['Human Resources'],metricDefinitions:metrics,writableDepartments:['Human Resources'],contributionCategories:[]}),list:async()=>structuredClone(entries),save:async p=>{saved.push(p);Object.assign(entries[0],p,{revision:4});}});
 try{
  await until(()=>h.d.querySelector('.kpi-update-row'));change(h.w,h.d.querySelector('input[type="date"]'),'2018-02-10');await until(()=>h.d.querySelector('.kpi-update-row'));click(h.w,h.d.querySelector('.kpi-update-row'));
  await until(()=>h.d.querySelector('[data-correct="original"]'));assert.equal(h.d.querySelector('[name="observedOn"]').min,'');assert.equal(h.d.querySelector('[name="observedOn"]').max,'');assert.equal(button(h.d,'Save entry').disabled,false);
  click(h.w,h.d.querySelector('[data-correct="original"]'));change(h.w,h.d.querySelector('[name="observedOn"]'),'2021-09-30');change(h.w,h.d.querySelector('[name="value"]'),'79');submit(h.w,h.d.querySelector('#quick-kpi-form'));
  await until(()=>saved.length===1 && h.d.querySelector('[data-correct="original"]')?.closest('section')?.textContent.includes('2021-09-30'));
  assert.equal(saved[0].id,'original');assert.equal(saved[0].expectedRevision,3);assert.equal(saved[0].period,'2021-09');assert.equal(saved[0].methodVersionId,'rules');assert.equal(saved[0].value,79);
 }finally{h.close();}
});


test('quick update target repair shows one editor and returns to result entry after saving',async()=>{
 const metric={...definitions[0],target:null},saved=[];
 const h=await mount('KpiUpdates',{scorecards:async()=>({metrics:[metric],observations:[]}),context:async()=>({admin:false,managedMetricIds:['cash'],departments:['Finance'],metricDefinitions:[metric],writableDepartments:['Finance'],contributionCategories:[]}),list:async()=>[],saveAnnualTarget:async p=>saved.push(p)});
 try{await until(()=>h.d.querySelector('.kpi-update-row'));change(h.w,h.d.querySelector('input[type="date"]'),'2027-02-16');click(h.w,h.d.querySelector('.kpi-update-row'));await until(()=>button(h.d,'Set target'));click(h.w,button(h.d,'Set target'));await until(()=>h.d.querySelector('#annual-target-form'));await until(()=>!h.d.querySelector('#quick-kpi-form'));change(h.w,h.d.querySelector('[name="annualTarget"]'),'100');submit(h.w,h.d.querySelector('#annual-target-form'));await until(()=>h.d.querySelector('#quick-kpi-form'));assert.equal(saved[0].effectiveMonth,'2027-02-01');assert.equal(saved[0].metricId,'cash');}finally{h.close();}
});
