import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,click,change,submit,button,weeklyFixture,rosterFixture} from './react-workspace-helpers.mjs';
const metric={id:'finance-1',name:'Days cash',domain:'Financial Health',scope:'enterprise',planned:true,ownerDepartments:['Finance'],unit:'days',aggregation:'latest',reportingMode:'snapshot',target:{operator:'gte',value:100}};
test('annual ranges retain a bad week, search KPIs, and move filters into a dialog',async()=>{
 const data={metrics:[metric],departments:['Finance'],observations:[['2027-02-01',110],['2027-02-08',80],['2027-02-15',120]].map(([date,value])=>({id:date,metricId:metric.id,period:date.slice(0,7),observedOn:date,value,kind:'result'})),regions:[],annualObjectives:[]};
 const requests=[],h=await mount('KpiScorecards',{scorecards:async()=>data,scorecardRange:async(start,end)=>{requests.push([start,end]);return data;}},{kind:'annual'});
 try{await until(()=>h.d.querySelector('input[type="date"]'));const dates=h.d.querySelectorAll('input[type="date"]');change(h.w,dates[0],'2027-02-01');change(h.w,dates[1],'2027-02-28');await until(()=>h.d.querySelector('.period-attention'));
  assert.match(h.d.querySelector('[data-measure="finance-1"]').textContent,/120 days/);assert.equal(h.d.querySelector('[name="scorecardScope"]'),null);
  click(h.w,h.d.querySelector('[aria-label="Filter scorecard"]'));await until(()=>h.d.querySelector('[role="dialog"] [name="scorecardScope"]'));click(h.w,button(h.d,'Done'));await until(()=>!h.d.querySelector('[role="dialog"]'));
  change(h.w,h.d.querySelector('input[type="search"]'),'Days cash');assert.equal(h.d.querySelectorAll('.scorecard-group').length,1);
  click(h.w,h.d.querySelector('[data-measure="finance-1"]'));await until(()=>h.d.querySelector('.kpi-chart'));assert.equal(h.d.querySelector('.signal-history'),null);assert.ok([...h.d.querySelectorAll('svg g[tabindex]')].some(p=>p.getAttribute('aria-label')?.includes('2027-02-08')));assert.ok(requests.some(([start,end])=>start==='2027-02-01'&&end==='2027-02-28'));
 }finally{h.close();}
});
test('weekly searches linked KPI names and opens a collapsed submission only for editing',async()=>{
 const data=weeklyFixture();data.kpis=[{id:'cash',name:'Days cash on hand'}];const doc={capacity:'enterprise',note:'',entries:[{id:'priority',title:'Finance review',desiredResult:'Review figures',kpiIds:['cash'],tasks:[],status:'good'}]};data.records=[{positionId:'finance',revision:1,submittedRevision:1,submitted:doc,draft:doc}];
 const h=await mount('Weekly',{weekly:async()=>data});
 try{await until(()=>h.d.querySelector('#weekly-search'));change(h.w,h.d.querySelector('#weekly-search'),'Days cash');assert.equal(h.d.querySelectorAll('.rollup-card').length,1);click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>button(h.d,'Edit submitted priorities')&&!button(h.d,'Edit submitted priorities').disabled);assert.equal(h.d.querySelector('#weekly-form'),null);click(h.w,button(h.d,'Edit submitted priorities'));assert.ok(h.d.querySelector('#weekly-form'));click(h.w,button(h.d,'Close editor'));assert.equal(h.d.querySelector('#weekly-form'),null);}finally{h.close();}
});
test('login reminder opens its baseline form and action updates use the shared side panel',async()=>{
 const alert={id:'alert',title:'Set cash baseline',destination:'baseline',metricId:metric.id,reportingMonth:'2027-02',occurrenceOn:'2027-02-01'},item={userId:'person',week:'2027-02-01',priorityId:'priority',taskId:'task',title:'Review PHFA decision',priorityTitle:'Finance review',status:'open',revision:0,reportRevision:1};
 const data={alerts:[alert],actions:[item]},baselines=[],saved=[];
 const store={attention:async()=>structuredClone(data),baselineContext:async()=>({canWrite:true,baselines}),kpiCatalog:async()=>({metrics:[metric]}),saveBaseline:async p=>saved.push(p),completeAlert:async()=>{data.alerts=[];},saveActionProgress:async p=>{saved.push(p);Object.assign(item,p);}};
 const h=await mount('NeedsAttention',store);
 try{await until(()=>button(h.d,'Set baseline'));click(h.w,button(h.d,'Set baseline'));await until(()=>h.d.querySelector('input[type="number"]'));change(h.w,h.d.querySelector('input[type="number"]'),'123');submit(h.w,h.d.querySelector('form'));await until(()=>h.d.body.textContent.includes('You’re caught up.'));assert.equal(saved[0].metricId,'finance-1');assert.equal(saved[0].value,123);
  click(h.w,button(h.d,'My action items'));await until(()=>button(h.d,'Update progress'));click(h.w,button(h.d,'Update progress'));change(h.w,h.d.querySelector('select'),'blocked');change(h.w,h.d.querySelector('textarea'),'PHFA decision pending');submit(h.w,h.d.querySelector('form'));await until(()=>h.d.body.textContent.includes('Status: blocked'));assert.equal(saved[1].note,'PHFA decision pending');
 }finally{h.close();}
});
test('admin creates a recurring action reminder without assigning a KPI',async()=>{
 const data={policies:[],alerts:[],scheduler:{active:true}},saved=[];
 const h=await mount('ReportingControls',{reportingControls:async()=>data,kpiCatalog:async()=>({metrics:[metric]}),saveReportingControls:async p=>{saved.push(p);data.alerts=[{...p,revision:1}];}},{roster:rosterFixture()});
 try{click(h.w,button(h.d,'Timing & alerts'));await until(()=>button(h.d,'Create reminder'));click(h.w,button(h.d,'Create reminder'));const form=h.d.querySelector('form');change(h.w,form.querySelector('input'),'Update action items');const selects=form.querySelectorAll('select');change(h.w,selects[0],'everyone');change(h.w,selects[1],'actions');change(h.w,[...form.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='weekly')),'weekly');submit(h.w,form);await until(()=>saved.length);assert.equal(saved[0].destination,'actions');assert.equal(saved[0].metric_id,null);assert.equal(saved[0].recurrence,'weekly');}finally{h.close();}
});

test('admin saves a message to ELT with an optional link to Quarterly',async()=>{
 const data={policies:[],alerts:[],scheduler:{active:true}},saved=[];
 const h=await mount('ReportingControls',{reportingControls:async()=>data,kpiCatalog:async()=>({metrics:[metric]}),saveReportingControls:async p=>{saved.push(p);data.alerts=[{...p,revision:1}];}},{roster:rosterFixture()});
 try{click(h.w,button(h.d,'Timing & alerts'));await until(()=>button(h.d,'Create reminder'));click(h.w,button(h.d,'Create reminder'));const form=h.d.querySelector('form');
  change(h.w,form.querySelector('input'),'Set next quarter’s theme');change(h.w,form.querySelector('textarea'),'Please agree the theme at the next ELT meeting.');
  change(h.w,form.querySelectorAll('select')[0],'elt');change(h.w,form.querySelectorAll('select')[1],'page');
  assert.equal(h.d.querySelector('[name="metricId"]'),null);submit(h.w,form);await until(()=>saved.length);
  assert.equal(saved[0].audience,'elt');assert.equal(saved[0].page_key,'quarterly');assert.equal(saved[0].metric_id,null);assert.match(saved[0].message,/next ELT meeting/);
 }finally{h.close();}
});

test('message-only reminders can be acknowledged without opening a task',async()=>{
 const data={alerts:[{id:'note',title:'Please review the agenda',message:'Bring one topic for discussion.\nThank you.',destination:'note',occurrenceOn:'2027-02-01'}],actions:[]};const saved=[];
 const h=await mount('NeedsAttention',{attention:async()=>structuredClone(data),completeAlert:async p=>{saved.push(p);data.alerts=[];}});
 try{await until(()=>button(h.d,'Acknowledge'));assert.match(h.d.body.textContent,/Bring one topic/);assert.equal(button(h.d,'Open my action items'),undefined);click(h.w,button(h.d,'Acknowledge'));await until(()=>h.d.body.textContent.includes('You’re caught up.'));assert.equal(saved[0].id,'note');}finally{h.close();}
});

test('selected-item reminders show only their linked actions with an escape to all items',async()=>{
 const one={userId:'person',week:'2027-02-01',priorityId:'priority',taskId:'one',title:'Selected decision',priorityTitle:'Finance review',status:'open'},two={...one,taskId:'two',title:'Unrelated decision'};
 const data={alerts:[{id:'selected',title:'Follow up this decision',message:'Please add the meeting outcome.',destination:'actions',actionScope:'selected',actionRefs:[one],occurrenceOn:'2027-02-01'}],actions:[one,two]};
 const h=await mount('NeedsAttention',{attention:async()=>data});
 try{await until(()=>button(h.d,'Review selected action items'));click(h.w,button(h.d,'Review selected action items'));assert.match(h.d.body.textContent,/Selected decision/);assert.doesNotMatch(h.d.body.textContent,/Unrelated decision/);assert.match(h.d.body.textContent,/Please add the meeting outcome/);click(h.w,button(h.d,'Show all my action items'));assert.match(h.d.body.textContent,/Unrelated decision/);}finally{h.close();}
});
