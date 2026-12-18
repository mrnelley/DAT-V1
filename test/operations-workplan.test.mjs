import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mount,until,click,submit,button} from './react-workspace-helpers.mjs';
const plan=JSON.parse(readFileSync('supabase/seeds/2027/ops-workplan-mapping.json','utf8'));
test('Operations source retains six tactics, a spacer, shared KPI identities and all deadlines',()=>{
 assert.equal(plan.sourceRows.length,7);
 assert.equal(plan.objectives.length,5);
 assert.equal(plan.tactics.length,6);
 assert.equal(plan.sourceRows[1].tacticId,null);
 assert.equal(plan.sourceRows[1].source['Strategic Pillar'],'Agility & Capability');
 assert.deepEqual(plan.kpiLinks.map(k=>k.existingMetricIds),[['ops-milestones-completed'],['operations-3'],['operations-2'],['operations-4'],['operations-1'],['operations-2']]);
 for(const [i,t] of plan.tactics.entries()){
  const source=plan.sourceRows.find(r=>r.tacticId===t.id).source;
  assert.equal(t.text,source.Tactics);assert.equal(t.ownerText,source.Owner);
  assert.equal(t.collaboratorText,source.Collaborator);assert.equal(t.annualGoalText,source['Annual Goal']);
  assert.equal(t.statusText,'On Track');assert.equal(t.projectPlanDueDateText,`12/${i+1}/2026`);
  for(const q of ['Q1','Q2','Q3','Q4'])assert.equal(t.milestones[q],source[q+' Milestone']);
 }
 assert.equal(plan.tactics[1].objectiveId,plan.tactics[4].objectiveId);
 assert.match(plan.tactics[2].collaboratorText,/Property Management\nResidents Services\nCommunity Relations/);
 assert.equal(plan.tactics[4].annualGoalText,'630');
});
test('Operations workplans expose supplied deadlines and save On Track without dropping milestones',async()=>{
 const tactics=plan.tactics.map(t=>({...t,title:t.text,content:t,objectiveTitle:plan.objectives.find(o=>o.id===t.objectiveId).title,department:plan.department,kpis:plan.kpiLinks.filter(k=>k.tacticId===t.id),metricIds:plan.kpiLinks.filter(k=>k.tacticId===t.id).flatMap(k=>k.existingMetricIds),status:t.statusText,note:'',completedMilestones:[],revision:1,canEdit:true}));
 const calls=[],h=await mount('Workplans',{workplans:async()=>({tactics}),scorecards:async()=>({metrics:[]}),saveWorkplan:async p=>calls.push(p)});
 try{
  await until(()=>h.d.querySelectorAll('[data-tactic]').length===6);
  for(const t of plan.tactics){const card=h.d.querySelector(`[data-tactic="${t.id}"]`);assert.ok(card.textContent.includes(`Project plan due: ${t.projectPlanDueDateText}`));}
  assert.ok([...h.d.querySelectorAll('.workplan-filters option')].some(o=>o.textContent==='Operations'));
  click(h.w,h.d.querySelector('[data-tactic="2027-ops-tactic-01"]').querySelector('summary button[title="Edit workplan"]'));
  await until(()=>h.d.querySelector('[role="dialog"] select'));
  assert.equal(h.d.querySelector('[role="dialog"] select').value,'On track');
  submit(h.w,h.d.querySelector('[role="dialog"] form'));
  await until(()=>!h.d.querySelector('[role="dialog"]'));
  assert.equal(calls[0].status,'On track');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].milestones)),plan.tactics[0].milestones);
 }finally{h.close();}
});
