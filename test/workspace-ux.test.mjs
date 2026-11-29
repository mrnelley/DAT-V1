import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, until, change, click, submit, button, basicStore, weeklyFixture, tick } from './react-workspace-helpers.mjs';
const context = { userId: 'person', positionTitle: 'Finance lead', departments: ['Finance'], writableDepartments: ['Finance'], metricDefinitions: [{ id: 'cash', name: 'Days cash', department: 'Finance', unit: 'days' }], contributionCategories: [] };
const fill = h => { change(h.w, h.d.querySelector('[name="value"]'), '50'); change(h.w, h.d.querySelector('[name="description"]'), 'Source register'); };

test('successful entry clears record fields, scrolls to its form and focuses its first field', async () => {
  const h = await mount('MetricEntry', { context: async () => context, list: async () => [], save: async () => {} });
  try {
    await until(() => h.d.querySelector('#metric-entry')); fill(h); submit(h.w, h.d.querySelector('form'));
    await until(() => h.d.activeElement === h.d.querySelector('[name="department"]'));
    assert.equal(h.d.querySelector('[name="value"]').value, ''); assert.equal(h.d.querySelector('[name="description"]').value, '');
    assert.equal(h.d.querySelector('[name="metric"]').value, 'Days cash'); assert.ok(h.w.scrollCalls.some(c => c.id === 'metric-entry'));
  } finally { h.close(); }
});
test('nested KPI entry uses the priority month and completes through its modal callback', async () => {
  const saved=[];let completed=false;
  const h = await mount('MetricEntry', { context: async () => context, list: async () => [], save: async p => saved.push(p) }, { linkedPriority: { weeklyUserId: 'person', weeklyWeek: '2026-11-30', priorityId: 'priority' }, reportingDepartment:'Finance', allowedMetricIds: ['cash'],onSaved:async()=>{completed=true;return true;} });
  try {
    await until(() => h.d.querySelector('#weekly-kpi-entry'));
    assert.equal(h.d.querySelector('[name="department"]'),null); assert.equal(h.d.querySelector('[name="period"]'),null);
    fill(h); submit(h.w, h.d.querySelector('form')); await until(()=>completed);
    assert.equal(saved[0].period,'2026-11'); assert.equal(saved[0].department,'Finance'); assert.equal(saved[0].priorityId,'priority');
    assert.ok(!h.w.scrollCalls.some(c => c.id === 'weekly-form'));
  } finally { h.close(); }
});
test('double submission sends once; a failed save retains text and focuses its error', async () => {
  let calls = 0, reject;
  const h = await mount('MetricEntry', { context: async () => context, list: async () => [], save: () => { calls++; return new Promise((_, fail) => { reject = fail; }); } });
  try {
    await until(() => h.d.querySelector('form')); fill(h); submit(h.w, h.d.querySelector('form')); submit(h.w, h.d.querySelector('form'));
    assert.equal(calls, 1); assert.equal(h.d.querySelector('fieldset').disabled, true); assert.equal(h.d.querySelector('form').getAttribute('aria-busy'), 'true');
    reject(new Error('Connection interrupted. Try again.')); await until(() => h.d.activeElement?.getAttribute('role') === 'alert');
    assert.equal(h.d.querySelector('[name="description"]').value, 'Source register'); assert.equal(h.d.querySelector('[name="value"]').value, '50');
    assert.ok(h.w.scrollCalls.some(c => c.role === 'alert')); assert.equal(button(h.d, 'Save entry').disabled, false); assert.equal(h.d.querySelector('form').getAttribute('aria-busy'), 'false');
  } finally { h.close(); }
});
test('saved record with failed refresh keeps visible history, blocks another save, and recovers without resubmitting', async () => {
  let fail = false, saves = 0;
  const h = await mount('MetricEntry', { context: async () => context, list: async () => { if (fail) throw new Error('Refresh unavailable'); return [{ id: 'existing', metricId: 'cash', label: 'Previously saved result', department: 'Finance', value: 10, description: 'Existing source', revision: 1 }]; }, save: async () => { saves++; fail = true; } });
  try {
    await until(() => h.d.querySelector('[data-correct]')); fill(h); submit(h.w, h.d.querySelector('form'));
    await until(() => h.d.body.textContent.includes('Saved to Compass, but'));
    assert.match(h.d.body.textContent, /Previously saved result/); assert.equal(button(h.d, 'Save entry').disabled, true);
    fail = false; click(h.w, button(h.d, 'Try again')); await until(() => button(h.d, 'Save entry') && !button(h.d, 'Save entry').disabled);
    assert.equal(saves, 1); assert.equal(h.d.querySelector('[name="value"]').value, '');
  } finally { h.close(); }
});
test('native validation identifies the invalid field and clears its message after editing', async () => {
  const h = await mount('MetricEntry', { context: async () => context, list: async () => [] });
  try {
    await until(() => h.d.querySelector('[name="value"]')); const input = h.d.querySelector('[name="value"]');
    h.w.flushTest(() => input.checkValidity()); await tick(); assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.ok(h.d.getElementById(input.getAttribute('aria-describedby'))?.textContent);
    change(h.w, input, '0'); await tick(); assert.equal(input.getAttribute('aria-invalid'), 'false');
  } finally { h.close(); }
});
test('page navigation resets reading position and keyboard focus', async () => {
  const h = await mount('App', basicStore(), {}, '#annual');
  try {
    await until(() => h.d.activeElement?.id === 'workspace-title'); click(h.w, h.d.querySelector('[data-surface="learn"]'));
    await until(() => h.d.querySelector('#workspace-title')?.textContent === 'Learn'); await tick();
    assert.equal(h.d.activeElement.id, 'workspace-title'); assert.equal(h.d.title, 'Learn | Compass');
    assert.ok(h.w.scrollCalls.some(c => c.id === 'workspace-title')); assert.ok(h.d.querySelector('.workspace-skip'));
  } finally { h.close(); }
});
test('weekly validation explains missing KPI links before sending and still permits incomplete drafts', async () => {
  const data = weeklyFixture(); data.kpis = [{ id: 'cash', name: 'Days cash', scope: 'enterprise' }]; let saves = 0;
  data.records = [{ positionId: 'finance', revision: 1, draft: { capacity: 'enterprise', note: '', entries: [{ id: 'p', title: 'Build cash', desiredResult: 'Increase reserves', commitmentType: 'enterprise', objectiveId: 'enterprise', due: '2026-09-18', tasks: [], kpiIds: [] }] } }];
  const h = await mount('Weekly', { weekly: async () => structuredClone(data), saveWeekly: async () => { saves++; } });
  try {
    await until(() => h.d.querySelector('[data-view="mine"]')); click(h.w, h.d.querySelector('[data-view="mine"]'));
    await until(() => h.d.querySelector('#weekly-form') && !h.d.querySelector('[data-refresh]').disabled); submit(h.w, h.d.querySelector('#weekly-form'));
    await until(() => h.d.activeElement?.getAttribute('role') === 'alert'); assert.equal(saves, 0); assert.match(h.d.body.textContent, /select at least one KPI/);
    click(h.w, h.d.querySelector('[data-save-draft]')); await until(() => saves === 1);
  } finally { h.close(); }
});
