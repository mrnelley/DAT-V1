import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,click,change,button,reportMonth} from './react-workspace-helpers.mjs';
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
