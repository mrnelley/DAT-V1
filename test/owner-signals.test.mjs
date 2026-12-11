import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerSignal,latestSignal,domainSignal} from '../src/features/scorecards/kpiSignals.js';
import {metricReading} from '../src/features/scorecards/scorecardGroups.js';
import {readingOnDate} from '../src/features/scorecards/reportingRange.js';
import {mount,until,change,submit,click,button,basicStore} from './react-workspace-helpers.mjs';
const signal=(status,extra={})=>({id:'one',status,official:true,userId:'head',observedOn:'2026-12-01',recordedAt:'2026-12-01T12:00:00Z',...extra});
test('the latest authorized reporter assessment updates the official KPI independently of numeric targets',()=>{
 const metric={id:'m',aggregation:'latest',reportingMode:'snapshot',target:{value:10,operator:'gte'},signals:[signal('risk'),signal('good',{id:'two',official:true,userId:'reporter',observedOn:'2026-12-02'})]};
 const results=[{id:'value',metricId:'m',period:'2026-12',observedOn:'2026-12-02',value:100,kind:'result'}];
 assert.equal(metricReading(metric,results,'2026-12').status,'good');assert.equal(readingOnDate(metric,results,'2026-12-02').status,'good');
 assert.equal(ownerSignal({...metric,signals:[]},'2026-12-02','good'),'pending');assert.equal(ownerSignal(metric,'2026-11-30'),'pending');assert.equal(ownerSignal(metric,'2027-01-01'),'pending');
 assert.equal(latestSignal(metric,'2026-12-02',{official:true,userId:'reporter'}).status,'good');
});
test('head chooses Off track in the shared form and retries retain the same signal',async()=>{
 const saved=[],metric={id:'m',name:'Cash',year:2026,aggregation:'latest',reportingMode:'snapshot',unit:'days',signals:[],ownerDepartments:['Finance']};let fail=true;
 const h=await mount('MetricEntry',{context:async()=>({userId:'head',departments:['Finance'],writableDepartments:['Finance'],managedMetricIds:['m'],metricDefinitions:[metric],contributionCategories:[]}),list:async()=>[],save:async p=>{saved.push(p);if(fail)throw Error('Connection failed');}});
 try{await until(()=>h.d.querySelector('[name="signal"]'));assert.equal(h.d.querySelector('[name="signal"]').value,'pending');change(h.w,h.d.querySelector('[name="value"]'),'12');change(h.w,h.d.querySelector('[name="signal"]'),'risk');submit(h.w,h.d.querySelector('form'));await until(()=>h.d.body.textContent.includes('Connection failed'));assert.equal(h.d.querySelector('[name="signal"]').value,'risk');fail=false;submit(h.w,h.d.querySelector('form'));await until(()=>saved.length===2);assert.equal(saved[0].signal,'risk');assert.equal(saved[0].id,saved[1].id);}finally{h.close();}
});
test('a department head scoreboard groups by primary department only',async()=>{
 const data={week:'2026-12-07',userId:'head',headDepartments:['Finance'],boundaries:{deadline_at:'2026-12-11T22:00:00Z',grace_at:'2026-12-14T14:00:00Z'},people:[{id:'head',title:'Head',department:'Finance',points:100,departments:['Finance']},{id:'cross',title:'Cross department',department:'Operations',departments:['Operations','Finance'],points:103},{id:'other',title:'No score access',department:'HR',points:null}],records:[],events:[{userId:'cross',week:'2026-12-07',points:3,outcome:'on_time'}],objectives:[],actionPositions:[],departmentalObjectives:[]};
 const h=await mount('Weekly',{weekly:async()=>data});try{await until(()=>h.d.querySelector('[data-view="review"]'));click(h.w,h.d.querySelector('[data-view="review"]'));await until(()=>h.d.querySelector('[aria-label="Department submission scores"]'));const section=h.d.querySelector('[aria-label="Department submission scores"]');assert.match(section.textContent,/Head/);assert.match(section.textContent,/100/);assert.doesNotMatch(section.textContent,/Cross department/);assert.doesNotMatch(section.textContent,/No score access/);}finally{h.close();}
});

test('domain override and reset leave nested KPI assessments untouched',()=>{
 const group={name:'Financial Health',status:'risk',items:[{status:'risk'}]};
 const domains=[{name:group.name,signals:[{id:'1',status:'good',observedOn:'2026-12-01',recordedAt:'1'},{id:'2',status:null,observedOn:'2026-12-03',recordedAt:'2'}]}];
 assert.equal(domainSignal(group,domains,'2026-12-02').status,'good');assert.equal(group.items[0].status,'risk');assert.equal(domainSignal(group,domains,'2026-12-04').status,'risk');assert.equal(domainSignal(group,domains,'2026-11-30').status,'risk');
});

test('domain planning preserves failures, sends an override, and offers return to calculation',async()=>{
 let saved,fail=true;const data={year:2026,metrics:[],annualObjectives:[],strategicObjectives:[],strategicMeasures:[],departments:[],canCreate:false,domainSignals:[{name:'Financial Health',canManage:true,latestId:null,signals:[]}]};
 const h=await mount('KpiPlanning',{kpiCatalog:async()=>structuredClone(data),saveDomainSignal:async payload=>{if(fail)throw Error('Another department head updated this domain. Refresh before saving.');saved=payload;data.domainSignals[0].latestId=payload.id;data.domainSignals[0].signals=[{...payload,recordedAt:'2026-12-08',name:'Head'}];}}, {initialYear:2026});
 try{await until(()=>button(h.d,'Domain signals'));click(h.w,button(h.d,'Domain signals'));await until(()=>[...h.d.querySelectorAll('select')].some(el=>el.textContent.includes('Financial Health')));change(h.w,[...h.d.querySelectorAll('select')].find(el=>el.textContent.includes('Financial Health')),'Financial Health');await until(()=>button(h.d,'Save domain signal'));const status=[...h.d.querySelectorAll('select')].find(el=>el.textContent.includes('Use calculated signal'));change(h.w,status,'risk');change(h.w,h.d.querySelector('textarea'),'Head review');submit(h.w,button(h.d,'Save domain signal').closest('form'));await until(()=>button(h.d,'Reload domain'));assert.equal(h.d.querySelector('textarea').value,'Head review');fail=false;submit(h.w,button(h.d,'Save domain signal').closest('form'));await until(()=>saved);assert.equal(saved.status,'risk');assert.equal(saved.expectedId,null);assert.equal(saved.domain,'Financial Health');}finally{h.close();}
});

test('a reporter workplan link closes the current drawer and highlights its qualifying workplan',async()=>{
 const metric={id:'cash',name:'Cash KPI',planned:true,unit:'days',aggregation:'latest',ownerDepartments:['Finance'],signals:[],reporters:[{kind:'workplan',userId:'reporter',name:'Reporter',workplanId:'plan',year:2026,title:'Qualifying plan'}]};
 const tactic={id:'plan',title:'Qualifying plan',department:'Finance',content:{},completedMilestones:[],kpis:[{id:'link',sourceLabel:'Cash KPI',existingMetricIds:['cash']}],ownerIds:[],projectLinks:[]};
 const h=await mount('App',basicStore({workplans:async()=>({year:2026,tactics:[tactic]}),scorecards:async()=>({metrics:[metric],observations:[]})}),{},'#workplans');
 try{await until(()=>button(h.d,'Cash KPI'));click(h.w,button(h.d,'Cash KPI'));await until(()=>h.d.querySelector('.scorecard-drawer'));const drawer=h.d.querySelector('.scorecard-drawer');click(h.w,button(drawer,'Qualifying plan'));await until(()=>!h.d.querySelector('.scorecard-drawer'));await until(()=>h.d.querySelector('[data-tactic="plan"]').classList.contains('evidence-highlight'));assert.equal(h.d.querySelector('[data-tactic="plan"]').open,true);}finally{h.close();}
});
