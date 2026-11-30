import test from 'node:test';
import assert from 'node:assert/strict';
import { annual2027Metrics as roster, annual2027Objectives, configuration2027, experienceComponents } from '../src/features/scorecards/annual2027.js';
import { approvedAnnualDomains } from '../src/features/scorecards/annual2026.js';
import { formulaResult, configurationProblem, metricForMonth } from '../src/features/scorecards/kpiMethods.js';
import { scorecardGroups, metricReading } from '../src/features/scorecards/scorecardGroups.js';
const metric = id => roster.find(m=>m.id===id);
const prepared = roster.map(m=>({...m,methods:[{id:m.id+'-2027',state:'published',version:1,effective_from:'2027-01-01',configuration:configuration2027(m,'annual-goal')}]}));
test('the 2027 roster covers each supplied team and retains all ten domains',()=>{
  assert.equal(roster.length,108);
  assert.equal(new Set(roster.map(m=>m.id)).size,roster.length);
  for(const m of roster) {
    assert.ok(approvedAnnualDomains.some(d=>d.name===m.domain),m.name);
    assert.ok(annual2027Objectives[m.objective],m.name);
    assert.equal(configurationProblem(configuration2027(m,'annual-goal')),'',m.name);
  }
  const groups=scorecardGroups({kind:'annual',data:{},metrics:prepared.map(m=>metricForMonth(m,'2027-01')),observations:[],month:'2027-01'});
  assert.deepEqual(groups.map(g=>g.name),approvedAnnualDomains.map(d=>d.name));
  assert.equal(groups.flatMap(g=>g.items).length,108);
  assert.ok(groups.every(g=>g.status==='pending'));
  assert.equal(groups.find(g=>g.name==='Enterprise Priorities').items.length,4);
});
test('shared measures keep one identity and each team scope; separate rent populations retain separate targets',()=>{
  assert.deepEqual(metric('property-management-5').ownerDepartments,['Property Management','Finance']);
  assert.equal(metric('property-management-5').target.value,2509940);
  assert.equal(metric('resident-advocacy-participants').departmentScopes['Resident Services'],'department');
  assert.equal(metric('resident-advocacy-participants').departmentScopes['Community Relations'],'enterprise');
  assert.equal(metric('pm-rent-collection-family').target.value,95);
  assert.equal(metric('pm-rent-collection-senior').target.value,98);
  assert.equal(metric('red-lihtc-awards').target.value,4);
});
test('targets and planning references never become reported observations',()=>{
  const headcount=prepared.find(m=>m.id==='human-resources-9');
  const read=metricReading(metricForMonth(headcount,'2027-01'),[],'2027-01');
  assert.equal(read.reading.value,null);
  assert.equal(read.metric.target.value,152);
  assert.equal(metric('hr-development-plan-count').target.value,75);
  assert.match(metric('hr-development-plan-count').goalNote,/75\/152/);
  assert.equal(metric('finance-3').baseline.value,2024563);
  assert.equal(metric('finance-3').target.value,1796563);
});
test('provisional and tracking-only goals remain neutral while zero is a valid goal',()=>{
  const read=(id,value)=>metricReading(metric(id),[{metricId:id,id:'1',period:'2027-01',observedOn:'2027-01-20',value}],'2027-01');
  assert.equal(read('property-management-13',9000).status,'pending');
  assert.equal(read('human-resources-5',9).status,'pending');
  assert.equal(read('property-management-1',0).status,'good');
  assert.equal(read('property-management-1',2).status,'watch');
});
test('resident experience uses the approved four weights and requires all percentages',()=>{
  const config={formula:'weighted_blend',components:experienceComponents,unit:'percent',aggregation:'latest'};
  assert.equal(formulaResult(config,{stability:99,tenure:60,positiveMoves:80,satisfaction:90}),84.9);
  assert.equal(formulaResult(config,{stability:99,tenure:'',positiveMoves:80,satisfaction:90}),null);
  assert.equal(formulaResult(config,{stability:99,tenure:101,positiveMoves:80,satisfaction:90}),null);
  assert.equal(formulaResult({...config,components:experienceComponents.map(c=>({...c,weight:10}))},{stability:99,tenure:60,positiveMoves:80,satisfaction:90}),null);
});
test('new plans do not make legacy 2026 KPIs part of 2027',()=>{
  const old={id:'old',methods:[{state:'published',version:1,effective_from:'2026-01-01',configuration:{year:2026,startsOn:'2026-01-01',annualObjectiveId:'old-goal'}}]};
  assert.equal(metricForMonth(old,'2027-01').planned,false);
  assert.equal(metricForMonth(prepared[0],'2026-12').planned,false);
});


test('confirmed turnover categories and cybersecurity target assess in the supplied direction',()=>{
 for(const [id,value,label] of [['property-management-12',8,'FT'],['pm-turnover-pt',14,'PT']]) {
  const m=metric(id);assert.equal(m.target.value,value);assert.equal(m.target.operator,'lte');assert.equal(m.goalStatus,'set');assert.ok(m.name.endsWith(label));
  assert.equal(metricReading(m,[{metricId:id,period:'2027-01',observedOn:'2027-01-20',value}],'2027-01').status,'good');
 }
 const m=metric('operations-1');assert.deepEqual(m.target,{value:630,operator:'gte'});assert.equal(m.goalStatus,'set');
 assert.equal(metricReading(m,[{metricId:m.id,period:'2027-01',observedOn:'2027-01-20',value:650}],'2027-01').status,'good');
 assert.notEqual(metricReading(m,[{metricId:m.id,period:'2027-01',observedOn:'2027-01-20',value:600}],'2027-01').status,'good');
});
