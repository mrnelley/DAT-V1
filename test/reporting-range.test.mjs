import test from 'node:test';
import assert from 'node:assert/strict';
import {metricOnDate,readingOnDate,metricRange,groupRange} from '../src/features/scorecards/reportingRange.js';
const metric={id:'cash',name:'Cash',unit:'days',aggregation:'latest',reportingMode:'snapshot',planned:true,target:{operator:'gte',value:100}};
const result=(day,value,id=day,stamp=day+'T12:00:00Z')=>({id,metricId:'cash',period:day.slice(0,7),observedOn:day,recordedAt:stamp,kind:'result',value});
test('a recovered KPI keeps its trouble in the full range and isolates it in a short range',()=>{
 const rows=[result('2027-02-01',110),result('2027-02-08',80),result('2027-02-15',120)];
 const full=metricRange(metric,rows,'2027-02-01','2027-02-28');assert.equal(full.status,'good');assert.equal(full.neededAttention,true);assert.equal(full.reading.value,120);
 const short=metricRange(metric,rows,'2027-02-08','2027-02-09');assert.equal(short.status,'watch');assert.equal(short.reading.value,80);
 const later=metricRange(metric,rows,'2027-02-16','2027-02-20');assert.equal(later.neededAttention,false);assert.equal(later.reading.value,120);
});
test('multiple reports on the same date preserve an intervening problem',()=>{
 const rows=[result('2027-02-01',110),result('2027-02-08',80,'dip','2027-02-08T12:00:00Z'),result('2027-02-08',120,'recovery','2027-02-08T15:00:00Z')];
 const item=metricRange(metric,rows,'2027-02-08','2027-02-08');assert.equal(item.status,'good');assert.equal(item.neededAttention,true);
 const group=groupRange([item],rows,'2027-02-08','2027-02-08');assert.equal(group.status,'good');assert.equal(group.neededAttention,true);assert.ok(group.history.some(h=>h.attentionCount===1));
});
test('date-specific rule versions do not borrow future targets and unreported data stays unknown',()=>{
 const m={...metric,methods:[{id:'old',version:1,state:'published',effective_from:'2027-01-01',configuration:{...metric,year:2027,startsOn:'2027-01-01'}},{id:'new',version:2,state:'published',effective_from:'2027-02-15',configuration:{...metric,year:2027,startsOn:'2027-01-01',target:{value:150,operator:'gte'}}}]};
 const rows=[{...result('2027-02-01',110),methodVersionId:'old'}];assert.equal(metricRange(m,rows,'2027-02-01','2027-02-10').status,'good');assert.equal(metricRange(m,rows,'2027-02-15','2027-02-20').status,'pending');
 assert.equal(metricRange(metric,[],'2027-02-01','2027-02-10').neededAttention,false);
});


test('dated unit edits keep historical units and require a baseline in the new unit',()=>{
 const cfg={year:2026,annualObjectiveId:'annual',startsOn:'2026-08-01',formula:'reported',reportingMode:'snapshot',aggregation:'latest',unit:'count'};
 const kpi={id:'satisfaction',methods:[{id:'old',state:'published',version:1,effective_from:'2026-08-01',configuration:cfg},{id:'new',state:'published',version:2,effective_from:'2026-11-01',configuration:{...cfg,unit:'percent'}}],baselines:[{date:'2026-08-01',value:40}]};
 assert.equal(metricOnDate(kpi,'2026-10-31').unit,'count');assert.equal(readingOnDate(kpi,[],'2026-10-31').value,40);
 assert.equal(metricOnDate(kpi,'2026-11-30').unit,'percent');assert.equal(readingOnDate(kpi,[],'2026-11-30').value,null);
 kpi.baselines.push({date:'2026-11-30',value:80});
 const reading=readingOnDate(kpi,[],'2026-11-30');assert.equal(reading.value,80);assert.equal(reading.unit,'percent');assert.equal(reading.baseline,true);
});


test('admin historical records report in their actual month and year using their saved rules',()=>{
 const cfg={year:2027,startsOn:'2027-01-01',annualObjectiveId:'annual',unit:'percent',formula:'reported',aggregation:'latest',reportingMode:'snapshot',target:{value:90,operator:'gte'}};
 const kpi={id:'satisfaction',methods:[{id:'rules',version:1,state:'published',effective_from:'2027-01-01',configuration:cfg}]};
 const row={id:'historical',metricId:kpi.id,methodVersionId:'rules',period:'2019-03',observedOn:'2019-03-15',value:78,kind:'result',adminPeriodOverride:true};
 assert.equal(readingOnDate(kpi,[row],'2019-02-28').value,null);
 const march=metricRange(kpi,[row],'2019-01-01','2019-03-31');assert.equal(march.metric.planned,true);assert.equal(march.reading.value,78);assert.equal(march.reading.unit,'percent');assert.equal(march.reading.target,null);
 assert.equal(readingOnDate(kpi,[row],'2020-03-31').value,null);
 const corrected={...row,period:'2021-09',observedOn:'2021-09-30',value:79};assert.equal(readingOnDate(kpi,[corrected],'2019-03-31').value,null);assert.equal(readingOnDate(kpi,[corrected],'2021-09-30').value,79);
});
