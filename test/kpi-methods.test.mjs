import test from 'node:test';
import assert from 'node:assert/strict';
import { formulaResult, metricForMonth, configurationProblem } from '../src/features/scorecards/kpiMethods.js';
import { calculateResult, progressSeries } from '../src/features/scorecards/kpiProgress.js';
const metric={id:'onboarding',methods:[{id:'july',version:1,state:'published',effective_from:'2027-07-15',configuration:{year:2027,startsOn:'2027-07-15',annualObjectiveId:'retention',formula:'percentage',aggregation:'weighted_rate',unit:'percent'}},{id:'august',version:2,state:'published',effective_from:'2027-08-01',configuration:{year:2027,startsOn:'2027-07-15',annualObjectiveId:'retention',formula:'percentage',aggregation:'latest',unit:'percent'}},{id:'draft',version:3,state:'draft',effective_from:'2027-09-01',configuration:{year:2027,aggregation:'sum'}}]};
test('midyear KPIs preserve missing history and use the rules effective for each month',()=>{
 const entries=[{id:'a',metricId:'onboarding',methodVersionId:'july',period:'2027-07',observedOn:'2027-07-20',numerator:9,denominator:10,value:90},{id:'b',metricId:'onboarding',methodVersionId:'july',period:'2027-07',observedOn:'2027-07-28',numerator:9,denominator:90,value:10},{id:'c',metricId:'onboarding',methodVersionId:'august',period:'2027-08',observedOn:'2027-08-08',numerator:8,denominator:10,value:80}];
 const series=progressSeries(metric,entries,'2027-09');
 assert.ok(series.slice(0,6).every(p=>p.value===null&&p.state==='not_started'));
 assert.equal(series[6].value,18); assert.equal(series[6].version,1);
 assert.equal(series[7].value,80); assert.equal(series[7].version,2);
 assert.equal(series[8].value,null); assert.equal(series[8].state,'missing'); assert.equal(series[8].version,2);
 assert.equal(metricForMonth(metric,'2028-01').planned,false);
});
test('supported formulas handle decimals, negative changes and invalid comparisons',()=>{
 assert.equal(formulaResult({formula:'difference'},{numerator:10.5,denominator:2.5}),8);
 assert.equal(formulaResult({formula:'ratio'},{numerator:10,denominator:4}),2.5);
 assert.equal(formulaResult({formula:'growth'},{numerator:80,denominator:100}),-20);
 assert.equal(formulaResult({formula:'percentage'},{numerator:9,denominator:10}),90);
 for(const formula of ['percentage','ratio','growth'])assert.equal(formulaResult({formula},{numerator:9,denominator:0}),null);
 assert.equal(formulaResult({formula:'reported'},{value:''}),null);
 assert.equal(calculateResult({aggregation:'ratio_of_totals'},[{numerator:8,denominator:2},{numerator:4,denominator:4}]),2);
 assert.equal(calculateResult({aggregation:'ratio_of_totals'},[{numerator:8,denominator:2},{numerator:4,denominator:-2}]),null);
});
test('configuration rejects invalid target and mismatched reporting year',()=>{
 const config={name:'Retention',definition:'Employees retained',sourceNote:'HR register',ownerDepartments:['HR'],annualObjectiveId:'goal',startsOn:'2027-07-01',effectiveFrom:'2027-07-01',year:2027,unit:'percent',formula:'percentage',aggregation:'weighted_rate',inputLabels:{numerator:'Retained employees',denominator:'Employees at start'}};
 assert.equal(configurationProblem(config),'');
 assert.match(configurationProblem({...config,target:{value:null}}),/numeric target/);
 assert.match(configurationProblem({...config,year:2026}),/planning year/);
});
