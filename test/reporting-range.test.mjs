import test from 'node:test';
import assert from 'node:assert/strict';
import {metricRange,groupRange} from '../src/features/scorecards/reportingRange.js';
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
