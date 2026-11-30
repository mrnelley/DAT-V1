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
