import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, until, change, click, submit, button, weeklyFixture, tick, reportMonth } from './react-workspace-helpers.mjs';
import { monthNow } from '../src/workspace/hooks.js';

const field = (d, label) => {
  const node = [...d.querySelectorAll('label')].find(n => n.textContent.replace(/\s*\*$/, '') === label);
  return node && d.getElementById(node.htmlFor);
};
const catalog = () => ({ year: 2026, departments: ['Finance', 'Fundraising'], metrics: [], strategicObjectives: [{ id: 'strategy', title: 'Financial resilience', pillar_id: 'growth' }], strategicMeasures: [{ id: 'outcome', title: 'Days cash on hand', pillar_id: 'growth' }], annualObjectives: [{ id: 'annual', title: 'Build operating reserves', strategic_objective_id: 'strategy', strategic_measure_id: 'outcome', year: 2026 }] });

test('annual scorecard records an update and edits its target without leaving the card', async () => {
  const month = monthNow();
  const year = Number(month.slice(0,4));
  const configuration = { name:'Days cash', unit:'days', formula:'reported', reportingMode:'snapshot', aggregation:'latest', ownerDepartments:['Finance'], year, annualObjectiveId:'annual', startsOn:month+'-01', inputLabels:{value:'Days cash reported'} };
  const metric = { id:'cash', name:'Days cash', planned:true, methods:[{id:'method',version:1,state:'published',effective_from:month+'-01',configuration}] };
  const data = {...catalog(),year,metrics:[metric],observations:[]};
  const context = {managedMetricIds:['cash'],departments:['Finance'],metricDefinitions:[metric],contributionCategories:[],metricPermissions:[{metricId:'cash',department:'Finance',canWrite:true}]};
  let savedProgress, savedTarget;
  const h = await mount('KpiScorecards', {
    scorecards:async()=>structuredClone(data), context:async()=>context,
    save:async p=>{savedProgress=p;data.observations.push({...p,kind:'result',methodVersionId:'method'});},
    saveAnnualTarget:async p=>{savedTarget=p;metric.annualTargets=[{effectiveMonth:p.effectiveMonth,revision:1,target:{operator:p.operator,value:p.value}}];},
  },{kind:'annual',access:{admin:true,metrics:true}});
  try {
    await until(()=>h.d.querySelector('.report-date-range input'));
    reportMonth(h,month);
    await until(()=>h.d.querySelector('[data-measure="cash"]'));
    click(h.w,h.d.querySelector('[data-measure="cash"]'));
    await until(()=>button(h.d,'Record progress'));
    click(h.w,button(h.d,'Record progress'));
    const form=h.d.querySelector('#scorecard-progress-form');
    assert.equal(form.querySelector('[name="metric"]'),null);
    assert.equal(form.querySelector('[name="period"]'),null);
    change(h.w,form.querySelector('[name="value"]'),'120');
    submit(h.w,form);
    await until(()=>h.d.querySelector('[data-measure="cash"] .kpi-current')?.textContent==='120 days' && !h.d.querySelector('#scorecard-progress-form'));
    assert.equal(savedProgress.metricId,'cash');
    assert.equal(savedProgress.period,month);
    click(h.w,button(h.d,'Set target'));
    const target=h.d.querySelector('#annual-target-form');
    change(h.w,target.querySelector('[name="annualTarget"]'),'130');
    submit(h.w,target);
    await until(()=>button(h.d,'Change target'));
    assert.equal(savedTarget.effectiveMonth,month+'-01');
    assert.match(h.d.querySelector('.scorecard-drawer').textContent,/Target: At least 130 days/);
  } finally { h.close(); }
});

test('KPI planning publishes named inputs, ownership and annual alignment with locked rules', async () => {
  const data = catalog(); let saved;
  const saveKpiDraft=async p=>{ saved=p.configuration; const draft={id:'method',metric_id:p.metricId,version:1,state:'draft',revision:1,effective_from:saved.effectiveFrom,configuration:saved};data.metrics=[{id:p.metricId,name:saved.name,methods:[draft]}];return draft; };
  const publishKpi=async()=>{data.metrics[0].methods[0].state='published';};
  const h = await mount('KpiPlanning', { kpiCatalog: async () => structuredClone(data), saveKpiDraft,publishKpi,kpiEvidence:async()=>({totalEntries:0,observations:[]}) });
  try {
    await until(() => button(h.d,'Create a KPI'));assert.equal(h.d.querySelector('#kpi-planning-form'),null);click(h.w,button(h.d,'Create a KPI'));await until(() => h.d.querySelector('#kpi-planning-form'));
    change(h.w, field(h.d, 'KPI name'), 'New units');
    change(h.w, field(h.d, 'What will this KPI tell us?'), 'Completed units from the development register');
    change(h.w, field(h.d, 'Data source and inclusion rules'), 'Completed units register, monthly additions only');
    change(h.w, field(h.d, 'Scope'), 'enterprise');
    change(h.w, field(h.d, 'Related department'), 'Finance');
    for (const checkbox of h.d.querySelectorAll('input[type="checkbox"]')) click(h.w, checkbox);
    change(h.w, field(h.d, 'Annual objective'), 'annual');
    change(h.w, field(h.d, 'Combine repeated results'), 'cumulative');
    change(h.w, field(h.d, 'Scorecard display'), 'bar');
    submit(h.w, h.d.querySelector('#kpi-planning-form'));
    await until(() => h.d.body.textContent.includes('KPI published. Calculation rules are locked.'));
    assert.equal(saved.scope, 'enterprise'); assert.equal(saved.annualObjectiveId, 'annual');
    assert.deepEqual([...saved.ownerDepartments], ['Finance', 'Fundraising']);
    assert.equal(saved.aggregation, 'cumulative'); assert.equal(saved.visualization, 'bar');
    assert.equal(field(h.d, 'KPI name').value, 'New units'); assert.ok(field(h.d,'KPI name').closest('fieldset').disabled); assert.ok(button(h.d,'Unlock editing'));
  } finally { h.close(); }
});

test('an uncertain new KPI save reuses its request identity and retains the form', async () => {
  const calls = []; const h = await mount('KpiPlanning', { kpiCatalog: async () => catalog(), saveKpiDraft: async p => { calls.push(p); throw new Error('Connection interrupted'); } });
  try {
    await until(() => button(h.d,'Create a KPI'));assert.equal(h.d.querySelector('#kpi-planning-form'),null);click(h.w,button(h.d,'Create a KPI'));await until(() => h.d.querySelector('#kpi-planning-form'));
    change(h.w, field(h.d, 'KPI name'), 'Retained name');
    change(h.w, field(h.d, 'What will this KPI tell us?'), 'Source register');
    change(h.w, field(h.d, 'Data source and inclusion rules'), 'Count new completed units');
    change(h.w, field(h.d, 'Annual objective'), 'annual');
    click(h.w, h.d.querySelector('input[type="checkbox"]'));
    submit(h.w, h.d.querySelector('#kpi-planning-form')); await until(() => h.d.body.textContent.includes('Connection interrupted'));
    submit(h.w, h.d.querySelector('#kpi-planning-form')); await until(() => calls.length === 2);
    assert.equal(calls[0].metricId, calls[1].metricId); assert.equal(field(h.d, 'KPI name').value, 'Retained name');
  } finally { h.close(); }
});

test('properties use a Property Manager position and a region, with regional and director positions', async () => {
  const data = { positions: [{ id: 'pm', title: 'Property Manager', position_kind: 'property_manager' }, { id: 'regional', title: 'Regional Manager', position_kind: 'regional_manager' }, { id: 'director', title: 'Director PM', position_kind: 'property_management_director' }], regions: [], properties: [{ id: 'property', name: 'College Avenue', revision: 2 }] };
  let region, assignment;
  const h = await mount('PropertyHierarchy', { propertyHierarchy: async () => structuredClone(data), saveRegion: async p => { region = p; data.regions.push({ id: p.id, name: p.name, revision: 1 }); }, assignProperty: async p => { assignment = p; } });
  try {
    await until(() => h.d.querySelector('[aria-label="Create region"]'));click(h.w,h.d.querySelector('[aria-label="Create region"]'));
    change(h.w, field(h.d, 'Region name'), 'Central');
    change(h.w, field(h.d, 'Regional Manager position (optional)'), 'regional');
    change(h.w, field(h.d, 'Director of Property Management (optional)'), 'director');
    submit(h.w, h.d.querySelector('#region-form'));
    await until(() => region && !h.d.querySelector('[role="dialog"]'));
    assert.equal(region.regionalManagerPositionId, 'regional'); assert.equal(region.directorPositionId, 'director');
    change(h.w, field(h.d, 'Property'), 'property');
    change(h.w, field(h.d, 'Property Manager position (optional)'), 'pm');
    change(h.w, field(h.d, 'Assigned region'), region.id);
    submit(h.w, h.d.querySelector('#property-assignment-form'));
    await until(() => assignment && field(h.d, 'Property').value === '');
    assert.equal(assignment.propertyManagerPositionId, 'pm'); assert.equal(assignment.regionId, region.id); assert.equal(assignment.expectedRevision, 2);
  } finally { h.close(); }
});

test('weekly submissions belong to one person; the plus modal appends without resending existing priorities', async () => {
  const data = weeklyFixture(); data.userId = 'person'; data.people = [{ ...data.positions[0], id: 'person', title: 'Person Name' }]; data.actionPositions = data.positions; delete data.positions; delete data.positionId;
  data.kpis = [{ id: 'cash', name: 'Days cash', scope: 'enterprise' }]; const saves = [];
  const h = await mount('Weekly', { weekly: async () => structuredClone(data), saveWeekly: async p => { saves.push(p); const document=p.action==='append'?{...data.records[0].submitted,entries:[...data.records[0].submitted.entries,p.entry]}:p.draft;data.records = [{ userId: p.userId, revision: saves.length, submittedRevision: saves.length, draft: document, submitted: document, firstAt: '2026-09-15T12:00:00Z' }]; } });
  try {
    await until(() => h.d.querySelector('#weekly-workspace')); click(h.w, h.d.querySelector('[data-view="mine"]')); await until(() => h.d.querySelector('#weekly-form') && !h.d.querySelector('[data-refresh]').disabled);
    click(h.w,h.d.querySelector('[name="capacity"][value="enterprise"]'));click(h.w,h.d.querySelector('[data-add]'));
    change(h.w,h.d.querySelector('[data-field="title"]'),'First priority');change(h.w,h.d.querySelector('[data-field="objectiveId"]'),'enterprise');change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'More operating reserves');click(h.w,h.d.querySelector('.workspace-priority-editor input[type="checkbox"]'));
    submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>h.d.querySelector('[aria-label="Add priority"]')&&!h.d.querySelector('[aria-label="Add priority"]').disabled);
    click(h.w,h.d.querySelector('[aria-label="Add priority"]'));await until(()=>h.d.querySelector('#weekly-priority-modal'));
    change(h.w,h.d.querySelector('[data-field="title"]'),'Second priority');change(h.w,h.d.querySelector('[data-field="supportType"]'),'enterprise');change(h.w,h.d.querySelector('[data-field="objectiveId"]'),'enterprise');change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'More operating reserves');click(h.w,h.d.querySelector('.workspace-priority-editor input[type="checkbox"]'));
    submit(h.w,h.d.querySelector('#weekly-priority-modal'));await until(()=>!h.d.querySelector('[role="dialog"]')&&h.d.querySelectorAll('.weekly-priority-card').length===2);
    assert.equal(saves[1].userId,'person');assert.equal(saves[1].expectedRevision,1);assert.equal(saves[1].action,'append');assert.equal(saves[1].draft,undefined);assert.equal(saves[1].entry.title,'Second priority');assert.deepEqual([...saves[1].entry.kpiIds],['cash']);
    assert.equal([...h.d.querySelectorAll('.weekly-kpi-progress button')].filter(b=>b.textContent==='Record KPI progress').length,2);
    assert.doesNotMatch(h.d.body.textContent,/ad.hoc/i);
  } finally { h.close(); }
});

test('ELT workspace details show shared results and linked weekly work', async () => {
  const data = { ...catalog(), metrics: [{ id: 'cash', name: 'Days cash', planned: true, annualObjectiveId: 'annual', aggregation: 'latest', unit: 'days', visualization: 'line', ownerDepartments: ['Finance'], target: { operator: 'gte', value: 100 } }], regions: [{ id: 'central', name: 'Central' }], observations: [{ id: '1', metricId: 'cash', period: '2026-09', observedOn: '2026-09-01', value: 150, kind: 'result', leadershipRoles: ['olt'], regionId: 'central' }, { id: '2', metricId: 'cash', period: '2026-09', observedOn: '2026-09-02', value: 0, kind: 'support', description: 'Funding secured', leadershipRoles: ['elt'], regionId: 'central' }], leadershipPriorities: [{ person: 'ELT Member', week: '2026-09-14', priority: { title: 'Secure financing', kpiIds: ['cash'] } }] };
  data.workContributions=data.leadershipPriorities;
  const h = await mount('EltWorkspace', { scorecards: async () => data,eltWorkspace:async()=>({canEdit:false,workspaces:[{id:'workspace',title:'Financial focus',metricIds:['cash']}],quarterLabel:'Q3 2026'}) });
  try {
    await until(() => h.d.querySelector('input[type="month"]')); change(h.w, h.d.querySelector('input[type="month"]'), '2026-09');
    await until(() => h.d.querySelector('.kpi-current')?.textContent === '150 days');
    click(h.w,h.d.querySelector('[data-measure="cash"]'));
    await until(()=>h.d.querySelector('.scorecard-drawer'));
    assert.match(h.d.body.textContent, /Funding secured/); assert.match(h.d.body.textContent, /Secure financing/);
    assert.match(h.d.querySelector('.scorecard-drawer').textContent,/Target:/);
  } finally { h.close(); }
});


test('active property portfolio retains five regional groups, aliases and address-based map links',async()=>{
 const roster=JSON.parse(readFileSync('supabase/seeds/2026/active-property-roster.json','utf8'));
 const data={positions:[],regions:roster.regions,properties:roster.properties.map(p=>({...p,region_id:p.regionId,location:p.address,active:true,portfolio_group:p.portfolioGroup,portfolio_source:p}))};
 const h=await mount('PropertyHierarchy',{propertyHierarchy:async()=>data});
 try{await until(()=>h.d.querySelectorAll('[data-portfolio-property]').length===65);
  assert.equal(h.d.querySelectorAll('.portfolio-region').length,5);assert.match(h.d.querySelector('.portfolio-region summary').textContent,/South Central PA - North/);
  change(h.w,h.d.querySelector('.property-portfolio select'),roster.regions.find(r=>r.name==='Delaware').id);
  assert.equal(h.d.querySelectorAll('[data-portfolio-property]').length,9);assert.ok(h.d.querySelector('.portfolio-region').open);
  change(h.w,h.d.querySelector('.property-portfolio select'),'');change(h.w,h.d.querySelector('.property-portfolio input[type="search"]'),'Mullbery');
  assert.equal(h.d.querySelectorAll('[data-portfolio-property]').length,1);assert.match(h.d.querySelector('[data-portfolio-property] h4').textContent,/Mulberry Corners/);
  const link=new URL(h.d.querySelector('.portfolio-map-links a').href);assert.equal(link.origin,'https://www.google.com');assert.equal(link.searchParams.get('api'),'1');assert.match(link.searchParams.get('query'),/301 West James Street/);
  assert.equal(h.d.querySelector('.portfolio-map-links a').rel,'noopener noreferrer');
 }finally{h.close();}
});
test('a region can be saved without inventing regional or director positions',async()=>{
 const data={positions:[],regions:[],properties:[]};let saved;
 const h=await mount('PropertyHierarchy',{propertyHierarchy:async()=>data,saveRegion:async p=>{saved=p;}});
 try{await until(()=>h.d.querySelector('[aria-label="Create region"]'));click(h.w,h.d.querySelector('[aria-label="Create region"]'));change(h.w,field(h.d,'Region name'),'North');assert.equal(field(h.d,'Regional Manager position (optional)').required,false);submit(h.w,h.d.querySelector('#region-form'));await until(()=>saved && !h.d.querySelector('[role="dialog"]'));assert.equal(saved.regionalManagerPositionId,'');assert.equal(saved.directorPositionId,'');await tick();}finally{h.close();}
});


test('department head can unlock a published KPI immediately, edit its unit, and publish it locked again',async()=>{
 const data=catalog();const cfg={name:'Employee satisfaction',definition:'Employee survey percentage',sourceNote:'Survey results',unit:'count',scope:'department',relatedDepartment:'Finance',ownerDepartments:['Finance'],annualObjectiveId:'annual',year:2026,startsOn:'2026-08-01',effectiveFrom:'2026-08-01',formula:'reported',aggregation:'latest',reportingMode:'snapshot',visualization:'line',inputLabels:{value:'Reported percentage'},target:null};
 const prior={id:'published',metric_id:'satisfaction',state:'published',version:1,revision:1,effective_from:'2026-08-01',configuration:cfg};
 data.metrics=[{id:'satisfaction',name:cfg.name,methods:[prior]}];let unlocked, saved, failUnlock=true;
 const h=await mount('KpiPlanning',{kpiCatalog:async()=>structuredClone(data),kpiEvidence:async()=>({totalEntries:1,observations:[]}),unlockKpi:async p=>{if(failUnlock)throw new Error('Unlock failed. Try again.');unlocked=p;data.metrics[0].methods.push({id:'draft',metric_id:'satisfaction',state:'draft',version:2,revision:1,effective_from:'2026-12-01',configuration:{...cfg,effectiveFrom:'2026-12-01'},change_reason:p.reason});},saveKpiDraft:async p=>{saved=p;const d=data.metrics[0].methods[1];d.configuration=p.configuration;d.revision++;return structuredClone(d);},publishKpi:async()=>{data.metrics[0].methods[1].state='published';}});
 try{
  await until(()=>h.d.querySelector('[name="planningKpi"]'));change(h.w,h.d.querySelector('[name="planningKpi"]'),'Employee');await until(()=>h.d.querySelector('[role="option"]'));assert.match(h.d.querySelector('[role="option"]').textContent,/Locked/);click(h.w,h.d.querySelector('[role="option"]'));
  await until(()=>button(h.d,'Unlock editing'));assert.equal(h.d.querySelector('#kpi-planning-form fieldset').disabled,true);assert.equal(button(h.d,'Unlock editing').disabled,false);
  assert.match(h.d.querySelector('.planning-lock-panel').textContent,/Locked · Read only/);
  click(h.w,button(h.d,'Unlock editing'));await until(()=>h.d.body.textContent.includes('Unlock failed. Try again.'));
  assert.equal(h.d.querySelector('#kpi-planning-form fieldset').disabled,true);assert.equal(unlocked,undefined);
  failUnlock=false;click(h.w,button(h.d,'Unlock editing'));await until(()=>!h.d.querySelector('#kpi-planning-form fieldset').disabled);
  assert.match(h.d.querySelector('.planning-lock-panel').textContent,/Unlocked · Editable draft/);
  assert.match(h.d.querySelector('.planning-lock-panel').textContent,/Draft saved · Not published/);
  assert.equal(unlocked.reason,'Department configuration update');assert.equal(unlocked.publishedVersionId,'published');assert.equal(field(h.d,'Unit').disabled,false);
  change(h.w,field(h.d,'Unit'),'percent');click(h.w,button(h.d,'Publish and lock rules'));
  await until(()=>button(h.d,'Unlock editing'));assert.equal(saved.configuration.unit,'percent');assert.equal(h.d.querySelector('#kpi-planning-form fieldset').disabled,true);assert.equal(prior.configuration.unit,'count');
 }finally{h.close();}
});
