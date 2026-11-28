import test from 'node:test';
import assert from 'node:assert/strict';
import { reportingDefaults, definitionReviewReason } from '../src/features/scorecards/reportingDefaults.js';
import { progressSeries } from '../src/features/scorecards/kpiProgress.js';
test('reported values retain their dated latest update without adding snapshots or supporting work',()=>{
 const metric={id:'cash',reportingMode:'snapshot',aggregation:'latest'};
 const entries=[{id:'a',metricId:'cash',period:'2026-10',observedOn:'2026-10-02',value:100},{id:'b',metricId:'cash',period:'2026-10',observedOn:'2026-10-20',value:120},{id:'c',metricId:'cash',period:'2026-11',observedOn:'2026-11-12',value:0,kind:'support'}];
 const series=progressSeries(metric,entries,'2026-11');
 assert.equal(series[9].value,120);assert.equal(series[10].value,120);
 assert.equal(series[10].observedOn,'2026-10-20');assert.equal(series[10].carried,true);
 assert.equal(series[8].value,null);
});
test('accounts receivable starts at the labeled assumption then uses the reported balance',()=>{
 const metric={id:'finance-3',...reportingDefaults['finance-3']};
 assert.equal(progressSeries(metric,[],'2026-10').at(-1).value,null);
 const opening=progressSeries(metric,[],'2026-11').at(-1);assert.equal(opening.value,1800000);assert.equal(opening.baseline,true);
 const latest=progressSeries(metric,[{id:'a',metricId:'finance-3',period:'2026-11',observedOn:'2026-11-29',value:1700000}],'2026-12').at(-1);
 assert.equal(latest.value,1700000);assert.equal(latest.baseline,false);assert.equal(latest.carried,true);
});
test('reporting presets use the requested units and leave reserved measures untouched',()=>{
 assert.equal(reportingDefaults['property-management-2'].unit,'USD');
 assert.equal(reportingDefaults['property-management-3'].unit,'percent');
 assert.match(reportingDefaults['hr-retention-12-month'].definition,/entire organization/);
 assert.match(reportingDefaults['operations-5'].sourceNote,/latest submitted deadline/);
 assert.equal(reportingDefaults['finance-11'],undefined);
 assert.equal(reportingDefaults['resident-services-4'],undefined);
 assert.match(definitionReviewReason({id:'resident-services-4'}),/reserved/);
 assert.ok(Object.values(reportingDefaults).every(p=>p.formula==='reported'&&p.aggregation==='latest'));
});
