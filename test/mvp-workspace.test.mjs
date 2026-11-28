import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, until, change, click, submit, button, weeklyFixture, tick } from './react-workspace-helpers.mjs';

const field = (d, label) => {
  const node = [...d.querySelectorAll('label')].find(n => n.textContent.replace(/\s*\*$/, '') === label);
  return node && d.getElementById(node.htmlFor);
};
const catalog = () => ({ year: 2026, departments: ['Finance', 'Fundraising'], metrics: [], strategicObjectives: [{ id: 'strategy', title: 'Financial resilience', pillar_id: 'growth' }], strategicMeasures: [{ id: 'outcome', title: 'Days cash on hand', pillar_id: 'growth' }], annualObjectives: [{ id: 'annual', title: 'Build operating reserves', strategic_objective_id: 'strategy', strategic_measure_id: 'outcome', year: 2026 }] });

test('KPI planning publishes named inputs, ownership and annual alignment with locked rules', async () => {
  const data = catalog(); let saved;
  const saveKpiDraft=async p=>{ saved=p.configuration; const draft={id:'method',metric_id:p.metricId,version:1,state:'draft',revision:1,effective_from:saved.effectiveFrom,configuration:saved};data.metrics=[{id:p.metricId,name:saved.name,methods:[draft]}];return draft; };
  const publishKpi=async()=>{data.metrics[0].methods[0].state='published';};
  const h = await mount('KpiPlanning', { kpiCatalog: async () => structuredClone(data), saveKpiDraft,publishKpi,kpiEvidence:async()=>({totalEntries:0,observations:[]}) });
  try {
    await until(() => h.d.querySelector('#kpi-planning-form'));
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
    assert.equal(field(h.d, 'KPI name').value, 'New units'); assert.ok(field(h.d,'KPI name').closest('fieldset').disabled); assert.ok(button(h.d,'Unlock for a dated change'));
  } finally { h.close(); }
});

test('an uncertain new KPI save reuses its request identity and retains the form', async () => {
  const calls = []; const h = await mount('KpiPlanning', { kpiCatalog: async () => catalog(), saveKpiDraft: async p => { calls.push(p); throw new Error('Connection interrupted'); } });
  try {
    await until(() => h.d.querySelector('#kpi-planning-form'));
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
    await until(() => h.d.querySelector('#region-form'));
    change(h.w, field(h.d, 'Region name'), 'Central');
    change(h.w, field(h.d, 'Regional Manager position'), 'regional');
    change(h.w, field(h.d, 'Director of Property Management'), 'director');
    submit(h.w, h.d.querySelector('#region-form'));
    await until(() => region && field(h.d, 'Region name').value === '');
    assert.equal(region.regionalManagerPositionId, 'regional'); assert.equal(region.directorPositionId, 'director');
    change(h.w, field(h.d, 'Property'), 'property');
    change(h.w, field(h.d, 'Property Manager position'), 'pm');
    change(h.w, field(h.d, 'Assigned region'), region.id);
    submit(h.w, h.d.querySelector('#property-assignment-form'));
    await until(() => assignment && field(h.d, 'Property').value === '');
    assert.equal(assignment.propertyManagerPositionId, 'pm'); assert.equal(assignment.regionId, region.id); assert.equal(assignment.expectedRevision, 2);
  } finally { h.close(); }
});

test('weekly submissions belong to one person; the next submission adds priorities and clears the form', async () => {
  const data = weeklyFixture(); data.userId = 'person'; data.people = [{ ...data.positions[0], id: 'person', title: 'Person Name' }]; data.actionPositions = data.positions; delete data.positions; delete data.positionId;
  data.kpis = [{ id: 'cash', name: 'Days cash', scope: 'enterprise' }]; const saves = [];
  const h = await mount('Weekly', { weekly: async () => structuredClone(data), saveWeekly: async p => { saves.push(p); data.records = [{ userId: p.userId, revision: saves.length, submittedRevision: saves.length, draft: p.draft, submitted: p.draft, firstAt: '2026-09-15T12:00:00Z' }]; } });
  try {
    await until(() => h.d.querySelector('#weekly-workspace')); click(h.w, h.d.querySelector('[data-view="mine"]')); await until(() => h.d.querySelector('#weekly-form') && !h.d.querySelector('[data-refresh]').disabled);
    for (const title of ['First priority', 'Second priority']) {
      click(h.w, h.d.querySelector('[name="capacity"][value="enterprise"]')); click(h.w, h.d.querySelector('[data-add]'));
      change(h.w, h.d.querySelector('[data-field="title"]'), title); change(h.w, h.d.querySelector('[data-field="objectiveId"]'), 'enterprise');
      change(h.w, h.d.querySelector('[data-field="desiredResult"]'), 'More operating reserves');
      click(h.w, h.d.querySelector('.workspace-priority-editor input[type="checkbox"]'));
      submit(h.w, h.d.querySelector('#weekly-form')); await until(() => !h.d.querySelector('[data-field="title"]')).catch(() => assert.fail(h.d.body.textContent)); await tick();
    }
    assert.equal(saves[1].userId, 'person'); assert.equal(saves[1].expectedRevision, 1);
    assert.deepEqual([...saves[1].draft.entries].map(p => p.title), ['First priority', 'Second priority']);
    assert.deepEqual([...saves[1].draft.entries[1].kpiIds], ['cash']);
    assert.ok(field(h.d, 'Submitted priority'));
  } finally { h.close(); }
});

test('ELT surface separates contribution evidence from organization results and regional targets', async () => {
  const data = { ...catalog(), metrics: [{ id: 'cash', name: 'Days cash', planned: true, annualObjectiveId: 'annual', aggregation: 'latest', unit: 'days', visualization: 'line', ownerDepartments: ['Finance'], target: { operator: 'gte', value: 100 } }], regions: [{ id: 'central', name: 'Central' }], observations: [{ id: '1', metricId: 'cash', period: '2026-09', observedOn: '2026-09-01', value: 150, kind: 'result', leadershipRoles: ['olt'], regionId: 'central' }, { id: '2', metricId: 'cash', period: '2026-09', observedOn: '2026-09-02', value: 0, kind: 'support', description: 'Funding secured', leadershipRoles: ['elt'], regionId: 'central' }], leadershipPriorities: [{ person: 'ELT Member', week: '2026-09-14', priority: { title: 'Secure financing', kpiIds: ['cash'] } }] };
  const h = await mount('KpiScorecards', { scorecards: async () => data }, { kind: 'leadership' });
  try {
    await until(() => h.d.querySelector('#report-month')); change(h.w, h.d.querySelector('#report-month'), '2026-09');
    await until(() => h.d.querySelector('.kpi-current')?.textContent === '150 days');
    assert.match(h.d.body.textContent, /0 recorded results · 1 supporting updates · 1 linked weekly priorities/);
    assert.match(h.d.body.textContent, /Funding secured/); assert.match(h.d.body.textContent, /Secure financing/);
    change(h.w, field(h.d, 'Property region'), 'central');
    assert.doesNotMatch(h.d.querySelector('.kpi-card').textContent, /Target:/);
    assert.match(h.d.querySelector('.kpi-card').textContent, /Awaiting assessment/);
  } finally { h.close(); }
});
