import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,change,click,submit,button,tick,weeklyFixture} from './react-workspace-helpers.mjs';
const setup=async(overrides={},data=weeklyFixture())=>{const store={weekly:async()=>structuredClone(data),...overrides},h=await mount('Weekly',store);await until(()=>h.d.querySelector('[data-view="mine"]'));return {...h,data,store};};
const mine=async h=>{click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>h.d.querySelector('#weekly-form')&&!h.d.querySelector('[data-refresh]').disabled);};
const openDepartmentMenu = h => {
 const control = h.d.querySelector('[data-field="departmentPriorityId"]').parentElement.querySelector('[role="combobox"]');
 h.w.flushTest(() => control.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
 return h.d.querySelector('[role="listbox"]');
};
const chooseDepartment = (h, value) => { openDepartmentMenu(h); click(h.w, h.d.querySelector(`[role="option"][data-value="${value}"]`)); };
const priority=title=>({id:title,title,desiredResult:'A clear outcome',commitmentType:'enterprise',objectiveId:'enterprise',departmentPriorityId:'',projectReference:'',due:'2026-09-18',status:'good',support:'',tasks:[]});
test('shared React board displays submitted work across positions and never draft text',async()=>{
 const data=weeklyFixture();data.positions.push({id:'hr',title:'Director HR',department:'Human Resources',canEdit:false});data.records=[{positionId:'finance',submitted:{entries:[priority('Published finance')]},draft:{entries:[priority('PRIVATE finance')]}},{positionId:'hr',submitted:{entries:[priority('Published people')]},draft:{entries:[priority('PRIVATE people')]}}];
 const h=await setup({},data);try{assert.match(h.d.body.textContent,/Published finance/);assert.match(h.d.body.textContent,/Published people/);assert.doesNotMatch(h.d.body.textContent,/PRIVATE/);assert.equal(h.d.querySelector('[data-save-draft]'),null);change(h.w,h.d.querySelector('#weekly-search'),'people');assert.equal(h.d.querySelectorAll('.rollup-card').length,1);change(h.w,h.d.querySelector('#weekly-search'),'');change(h.w,h.d.querySelector('#weekly-department'),'Finance');assert.equal(h.d.querySelectorAll('.rollup-card').length,1);assert.doesNotMatch(h.d.querySelector('#weekly-board-cards').textContent,/Published people/);}finally{h.close();}
});
test('refresh preserves edits made while loading and the original optimistic revision',async()=>{
 const data=weeklyFixture();data.records=[{positionId:'finance',revision:4,draft:{capacity:'capacity',note:'Original note',entries:[]}}];let resolve,hold=false,saved;
 const h=await setup({weekly:async()=>hold?new Promise(r=>{resolve=r;}):structuredClone(data),saveWeekly:async p=>{saved=p;}},data);try{await mine(h);change(h.w,h.d.querySelector('[name="note"]'),'Unsaved note');hold=true;click(h.w,h.d.querySelector('[data-refresh]'));await until(()=>resolve);change(h.w,h.d.querySelector('[name="note"]'),'Typed while refreshing');data.records[0].revision=5;data.records[0].draft.note='Other session';hold=false;resolve(structuredClone(data));await until(()=>!h.d.querySelector('[data-refresh]').disabled);assert.equal(h.d.querySelector('[name="note"]').value,'Typed while refreshing');click(h.w,h.d.querySelector('[data-view="rollup"]'));await tick();await mine(h);assert.equal(h.d.querySelector('[name="note"]').value,'Typed while refreshing');click(h.w,h.d.querySelector('[data-save-draft]'));await until(()=>saved);assert.equal(saved.expectedRevision,4);assert.equal(saved.draft.note,'Typed while refreshing');}finally{h.close();}
});
test('failed refresh retains the board and older week requests cannot replace newer results',async()=>{
 const data=weeklyFixture();let fail=false,pending=[];const h=await setup({weekly:async week=>{if(fail)throw new Error('Connection interrupted');if(week&&week!==data.week)return new Promise(resolve=>pending.push({week,resolve}));return structuredClone(data);}},data);try{fail=true;click(h.w,h.d.querySelector('[data-refresh]'));await until(()=>h.d.body.textContent.includes('Refresh failed'));assert.equal(h.d.querySelector('[data-refresh]').disabled,false);fail=false;change(h.w,h.d.querySelector('#weekly-week'),'2026-09-21');change(h.w,h.d.querySelector('#weekly-week'),'2026-09-28');await until(()=>pending.length===2);pending[1].resolve({...structuredClone(data),week:pending[1].week});await until(()=>h.d.querySelector('#weekly-week').value==='2026-09-28');pending[0].resolve({...structuredClone(data),week:pending[0].week});await tick();assert.equal(h.d.querySelector('#weekly-week').value,'2026-09-28');}finally{h.close();}
});
test('department choices put own department first and persist cross-department commitments',async()=>{
 const data=weeklyFixture();let saved;const h=await setup({saveWeekly:async p=>{saved=p;data.records=[{positionId:'finance',revision:1,submittedRevision:1,draft:p.draft,submitted:p.draft}];}},data);try{await mine(h);click(h.w,h.d.querySelector('[name="capacity"][value="capacity"]'));click(h.w,h.d.querySelector('[data-add]'));const menu=openDepartmentMenu(h);assert.deepEqual([...menu.querySelectorAll('.MuiListSubheader-root')].map(g=>g.textContent),['Finance','Community Relations']);click(h.w,menu.querySelector('[data-value="cr"]'));change(h.w,h.d.querySelector('[data-field="title"]'),'Follow up sponsorships');change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'Renewals confirmed');submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>h.d.body.textContent.includes('Submitted to Compass.'));assert.equal(saved.draft.entries[0].departmentPriorityId,'cr');assert.equal(saved.draft.entries[0].objectiveId,'');assert.equal(saved.draft.entries[0].commitmentType,'department');click(h.w,h.d.querySelector('[data-view="rollup"]'));await tick();assert.match(h.d.body.textContent,/Community Relations · Retain corporate sponsors/);}finally{h.close();}
});
test('one weekly priority saves both alignments and displays both after refresh',async()=>{
 const data=weeklyFixture();let saved;
 const h=await setup({saveWeekly:async p=>{saved=p;data.records=[{positionId:'finance',revision:1,submittedRevision:1,firstAt:'2026-09-14T12:00:00Z',draft:p.draft,submitted:p.draft}];}},data);
 try{await mine(h);click(h.w,h.d.querySelector('[data-add]'));change(h.w,h.d.querySelector('[data-field="title"]'),'Keep priority');change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'A clear outcome');change(h.w,h.d.querySelector('[data-field="supportType"]'),'both');change(h.w,h.d.querySelector('[data-field="objectiveId"]'),'enterprise');chooseDepartment(h,'fin');
  assert.equal(h.d.querySelector('[data-field="objectiveId"]').value,'enterprise');assert.equal(h.d.querySelector('[data-field="commitmentType"]'),null);submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>saved && h.d.querySelector('#my-submitted-priorities'));
  assert.equal(saved.draft.entries[0].objectiveId,'enterprise');assert.equal(saved.draft.entries[0].departmentPriorityId,'fin');assert.equal(saved.draft.capacity,'enterprise');
  assert.match(h.d.querySelector('#my-submitted-priorities').textContent,/Advance College Ave/);assert.match(h.d.querySelector('#my-submitted-priorities').textContent,/Improve cash position/);
  click(h.w,h.d.querySelector('[data-view="rollup"]'));await until(()=>h.d.querySelector('.rollup-entry'));assert.equal(h.d.querySelectorAll('.rollup-entry .priority-alignment').length,2);
  click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>button(h.d,'Edit submitted priorities')&&!button(h.d,'Edit submitted priorities').disabled);click(h.w,button(h.d,'Edit submitted priorities'));await until(()=>h.d.querySelector('#weekly-form'));change(h.w,h.d.querySelector('[data-field="objectiveId"]'),'');assert.equal(h.d.querySelector('[data-field="departmentPriorityId"]').value,'fin');assert.equal(h.d.querySelector('[data-field="title"]').value,'Keep priority');
 }finally{h.close();}
});

test('choosing a workplan adds its KPIs without discarding enterprise KPI selections',async()=>{
 const data=weeklyFixture();data.kpis=[{id:'cash',name:'Cash',scope:'enterprise'},{id:'dept',name:'Department result',scope:'department'}];
 data.workplanContext={tactics:[{id:'fin',metricIds:['dept'],content:{milestones:{}},kpis:[]}]};
 data.records=[{positionId:'finance',revision:1,draft:{capacity:'enterprise',entries:[{...priority('Both KPI scopes'),kpiIds:['cash']}]}}];
 const h=await setup({},data);try{await mine(h);change(h.w,h.d.querySelector('[data-field="supportType"]'),'both');chooseDepartment(h,'fin');const checks=[...h.d.querySelectorAll('.weekly-kpi-options input,fieldset input[type="checkbox"]')];assert.equal(checks.filter(n=>n.checked).length,2);assert.equal(h.d.querySelector('[data-field="objectiveId"]').value,'enterprise');}finally{h.close();}
});

test('multiple priorities retain controlled fields, respect the twelve-priority cap and allow removal',async()=>{
 const data=weeklyFixture();let saved;const h=await setup({saveWeekly:async p=>{saved=p;data.records=[{positionId:'finance',revision:1,draft:p.draft}];}},data);try{await mine(h);click(h.w,h.d.querySelector('[data-add]'));change(h.w,h.d.querySelector('[data-field="title"]'),'First priority');click(h.w,h.d.querySelector('[data-add]'));change(h.w,h.d.querySelector('[data-entry="1"][data-field="title"]'),'Second priority');for(let i=2;i<12;i++)click(h.w,h.d.querySelector('[data-add]'));assert.equal(h.d.querySelector('[data-add]').disabled,true);assert.equal(h.d.querySelector('[data-field="title"]').value,'First priority');click(h.w,h.d.querySelector('[data-remove="11"]'));assert.equal(h.d.querySelector('[data-add]').disabled,false);click(h.w,h.d.querySelector('[data-save-draft]'));await until(()=>saved);assert.equal(saved.draft.entries.length,11);assert.equal(saved.draft.entries[1].title,'Second priority');}finally{h.close();}
});
test('shared action details expose submitted owners and status without edit controls',async()=>{
 const data=weeklyFixture(),entry=priority('Published');entry.tasks=[{title:'Action',owner:'finance',due:'2026-09-18',status:'blocked'}];data.records=[{positionId:'finance',submitted:{entries:[entry]}}];const h=await setup({},data);try{assert.match(h.d.body.textContent,/Action/);assert.match(h.d.body.textContent,/Stuck/);assert.match(h.d.body.textContent,/Director, Finance/);assert.equal(h.d.querySelector('textarea'),null);}finally{h.close();}
});
test('opt-out submits without browser persistence; failed saves retain text and allow retry',async()=>{
 const data=weeklyFixture();let fail=true,saved;const h=await setup({saveWeekly:async p=>{if(fail)throw new Error('Revision conflict');saved=p;data.records=[{positionId:'finance',revision:1,draft:p.draft,submitted:p.draft}];}},data);try{await mine(h);click(h.w,h.d.querySelector('[name="capacity"][value="capacity"]'));change(h.w,h.d.querySelector('[name="note"]'),'Important work');submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>h.d.body.textContent.includes('Revision conflict'));assert.equal(h.d.querySelector('[name="note"]').value,'Important work');assert.doesNotMatch(h.d.body.textContent,/Submitted to Compass/);fail=false;submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>h.d.body.textContent.includes('Submitted to Compass'));assert.equal(saved.draft.capacity,'capacity');assert.equal(saved.draft.entries.length,0);assert.equal(h.w.localStorage.length,0);}finally{h.close();}
});
test('carry-forward deduplicates priorities and drops completed and cancelled actions',async()=>{
 const data=weeklyFixture(),entry=priority('Previous');entry.tasks=[{id:'one',title:'Open',status:'open'},{id:'two',title:'Done',status:'complete'},{id:'three',title:'Cancelled',status:'cancelled'}];const h=await setup({weekly:async week=>week==='2026-09-07'?{...structuredClone(data),records:[{positionId:'finance',submitted:{entries:[entry]}}]}:structuredClone(data)},data);try{await mine(h);click(h.w,h.d.querySelector('[data-carry]'));await until(()=>h.d.querySelector('[data-field="title"]'));await until(()=>!button(h.d,'Bring forward last week').closest('fieldset').disabled);click(h.w,h.d.querySelector('[data-carry]'));await tick();assert.equal(h.d.querySelectorAll('.workspace-priority-editor').length,1);assert.equal(h.d.querySelectorAll('[data-task][data-field="title"]').length,1);assert.equal(h.d.querySelector('[data-field="due"]').value,'2026-09-18');}finally{h.close();}
});
test('successful save followed by failed reload blocks editing until a fresh revision arrives',async()=>{
 let fail=false;const data=weeklyFixture(),h=await setup({weekly:async()=>{if(fail)throw new Error('Offline');return structuredClone(data);},saveWeekly:async p=>{data.records=[{positionId:'finance',revision:1,draft:p.draft}];fail=true;}},data);try{await mine(h);click(h.w,h.d.querySelector('[data-save-draft]'));await until(()=>h.d.body.textContent.includes('Refresh before editing again'));assert.equal(h.d.querySelector('#weekly-form fieldset').disabled,true);fail=false;click(h.w,h.d.querySelector('[data-refresh]'));await until(()=>!h.d.querySelector('#weekly-form fieldset').disabled);}finally{h.close();}
});

for (const [label, person, expected] of [
 ['department head without a primary position', {department:null,headDepartments:['Finance']}, ['Finance','Community Relations']],
 ['secondary affiliation cannot displace primary department', {department:'Community Relations',departments:[' finance ']}, ['Community Relations','Finance']],
 ['no assignment', {department:null,departments:[]}, ['Community Relations','Finance']],
 ['multiple assigned departments', {department:null,departments:['Finance','Community Relations']}, ['Community Relations','Finance']],
]) test('weekly priority order: '+label,async()=>{
 const data=weeklyFixture();Object.assign(data.positions[0],person);data.workplanContext={headDepartments:person.headDepartments};
 data.departmentalObjectives.push({id:'old',title:'Previous year',department:'Finance',year:2025,active:true});
 const h=await setup({},data);
 try{await mine(h);click(h.w,h.d.querySelector('[name="capacity"][value="capacity"]'));click(h.w,h.d.querySelector('[data-add]'));
 const menu=openDepartmentMenu(h);assert.deepEqual([...menu.querySelectorAll('.MuiListSubheader-root')].map(g=>g.textContent),expected);assert.equal(menu.querySelector('[data-value="old"]'),null);
 assert.equal(menu.querySelectorAll('[role="option"][data-value]').length,3);
 }finally{h.close();}
});
test('initiative choices without a primary department ignore secondary affiliations and still filter',async()=>{
 const data=weeklyFixture();data.positions[0].department=null;data.positions[0].departments=['Finance'];
 data.workplanContext={tactics:[{id:'cr',objectiveId:'a',objectiveTitle:'Community initiative',department:'Community Relations'},{id:'fin',objectiveId:'b',objectiveTitle:'Finance initiative',department:'Finance'}]};
 const h=await setup({},data);try{await mine(h);click(h.w,h.d.querySelector('[name="capacity"][value="capacity"]'));click(h.w,h.d.querySelector('[data-add]'));
 const select=[...h.d.querySelectorAll('select')].find(s=>s.textContent.includes('All initiatives'));
 assert.deepEqual([...select.options].map(o=>o.value),['','a','b']);change(h.w,select,'b');const menu=openDepartmentMenu(h);assert.ok(menu.querySelector('[data-value="fin"]'));assert.equal(menu.querySelector('[data-value="cr"]'),null);
 }finally{h.close();}
});

test('historical enterprise links retain their titles and remain selectable only on their existing priority',async()=>{
 const data=weeklyFixture();data.objectiveHistory=[{id:'retired',title:'Original Q3 objective',active:false}];
 const entry={...priority('Historical work'),objectiveId:'retired'};
 data.records=[{positionId:'finance',revision:1,draft:{capacity:'enterprise',entries:[entry]},submitted:{capacity:'enterprise',entries:[entry]}}];
 const h=await setup({},data);try{assert.match(h.d.querySelector('.priority-alignment').textContent,/Original Q3 objective/);click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>button(h.d,'Edit submitted priorities')&&!button(h.d,'Edit submitted priorities').disabled);click(h.w,button(h.d,'Edit submitted priorities'));const select=h.d.querySelector('[data-field="objectiveId"]');assert.equal(select.value,'retired');assert.match(select.selectedOptions[0].textContent,/Previous priority/);click(h.w,h.d.querySelector('[data-add]'));assert.equal(h.d.querySelector('[data-entry="1"][data-field="objectiveId"]').querySelector('[value="retired"]'),null);}finally{h.close();}
});

for(const mode of ['enterprise','department','both','neither']) test('support choice '+mode+' supplies its fields and persists with action items',async()=>{
 const data=weeklyFixture();data.kpis=[{id:'cash',name:'Cash',scope:'enterprise'}];let saved;
 const h=await setup({saveWeekly:async p=>{saved=p;data.records=[{positionId:'finance',revision:1,firstAt:'2026-09-14T12:00:00Z',draft:p.draft,submitted:p.draft}];}},data);
 try{await mine(h);click(h.w,h.d.querySelector('[data-add]'));change(h.w,h.d.querySelector('[data-field="supportType"]'),mode);
  const enterprise=['enterprise','both'].includes(mode),department=['department','both'].includes(mode);
  assert.equal(!!h.d.querySelector('[data-field="objectiveId"]'),enterprise);assert.equal(!!h.d.querySelector('[data-field="departmentPriorityId"]'),department);
  change(h.w,h.d.querySelector('[data-field="title"]'),'Scenario '+mode);change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'Finish the agreed work');
  if(enterprise)change(h.w,h.d.querySelector('[data-field="objectiveId"]'),'enterprise');if(department)chooseDepartment(h,'fin');
  if(mode!=='neither')click(h.w,h.d.querySelector('#weekly-form input[type="checkbox"]'));
  click(h.w,h.d.querySelector('[data-add-task]'));change(h.w,h.d.querySelector('[data-task="0"][data-field="title"]'),'Prepare next step');
  submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>saved && h.d.querySelector('#my-submitted-priorities'));
  const entry=saved.draft.entries[0];assert.equal(entry.supportType,mode);assert.equal(entry.tasks[0].title,'Prepare next step');assert.equal(!!entry.objectiveId,enterprise);assert.equal(!!entry.departmentPriorityId,department);
  if(mode==='neither'){assert.equal(entry.kpiIds.length,0);assert.match(h.d.querySelector('#my-submitted-priorities').textContent,/Independent priority/);}
  click(h.w,button(h.d,'Edit submitted priorities'));assert.equal(h.d.querySelector('[data-field="supportType"]').value,mode);
 }finally{h.close();}
});

test('switching support hides and restores chosen links while preserving action items and optional KPIs',async()=>{
 const data=weeklyFixture();data.kpis=[{id:'cash',name:'Cash',scope:'enterprise'}];let saved;
 const h=await setup({saveWeekly:async p=>{saved=p;}},data);
 try{await mine(h);click(h.w,h.d.querySelector('[data-add]'));const choice=()=>h.d.querySelector('[data-field="supportType"]');change(h.w,choice(),'both');change(h.w,h.d.querySelector('[data-field="objectiveId"]'),'enterprise');chooseDepartment(h,'fin');click(h.w,h.d.querySelector('#weekly-form input[type="checkbox"]'));click(h.w,h.d.querySelector('[data-add-task]'));change(h.w,h.d.querySelector('[data-task="0"][data-field="title"]'),'Keep action');change(h.w,choice(),'neither');assert.equal(h.d.querySelector('[data-field="objectiveId"]'),null);change(h.w,choice(),'both');assert.equal(h.d.querySelector('[data-field="objectiveId"]').value,'enterprise');assert.equal(h.d.querySelector('[data-field="departmentPriorityId"]').value,'fin');change(h.w,choice(),'neither');click(h.w,h.d.querySelector('[data-save-draft]'));await until(()=>saved);const entry=saved.draft.entries[0];assert.equal(entry.objectiveId,'');assert.equal(entry.departmentPriorityId,'');assert.equal(entry.tasks[0].title,'Keep action');assert.deepEqual(Array.from(entry.kpiIds),['cash']);}finally{h.close();}
});


test('priority modal retains failed entries and closes only after a successful retry',async()=>{
 const data=weeklyFixture(),entry={...priority('Existing'),supportType:'neither',objectiveId:''};data.records=[{positionId:'finance',revision:1,submittedRevision:1,draft:{capacity:'capacity',entries:[entry]},submitted:{capacity:'capacity',entries:[entry]}}];let fails=true,calls=0;
 const h=await setup({saveWeekly:async p=>{calls++;if(fails)throw Error('Connection interrupted');assert.equal(p.action,'append');assert.equal(p.draft,undefined);data.records[0].submitted.entries.push(p.entry);data.records[0].revision++;}},data);
 try{click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>h.d.querySelector('[aria-label="Add priority"]')&&!h.d.querySelector('[aria-label="Add priority"]').disabled);click(h.w,h.d.querySelector('[aria-label="Add priority"]'));await until(()=>h.d.querySelector('#weekly-priority-modal'));
 change(h.w,h.d.querySelector('[data-field="title"]'),'A new priority');change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'A new outcome');submit(h.w,h.d.querySelector('#weekly-priority-modal'));await until(()=>h.d.body.textContent.includes('Connection interrupted'));
 assert.equal(h.d.querySelector('[data-field="title"]').value,'A new priority');assert.equal(h.d.querySelectorAll('.weekly-priority-card').length,1);
 h.w.confirm=()=>false;click(h.w,h.d.querySelector('[aria-label="Close editor"]'));assert.ok(h.d.querySelector('#weekly-priority-modal'));
 fails=false;submit(h.w,h.d.querySelector('#weekly-priority-modal'));await until(()=>!h.d.querySelector('[role="dialog"]')&&h.d.querySelectorAll('.weekly-priority-card').length===2);assert.equal(calls,2);assert.doesNotMatch(h.d.body.textContent,/ad.hoc/i);
 }finally{h.close();}
});
for(const mode of ['read-only','limit'])test('priority addition respects '+mode,async()=>{
 const data=weeklyFixture(),entries=Array.from({length:mode==='limit'?12:2},(_,i)=>({...priority('Priority '+i),supportType:'neither',objectiveId:''}));data.records=[{positionId:'finance',revision:1,draft:{capacity:'capacity',entries},submitted:{capacity:'capacity',entries}}];
 const h=await setup({workspaceSession:()=>({allowWrites:mode!=='read-only'})},data);try{click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>h.d.querySelector('.weekly-priority-card'));const plus=h.d.querySelector('[aria-label="Add priority"]');if(mode==='read-only'){assert.equal(plus,null);assert.ok([...h.d.querySelectorAll('.weekly-grip')].every(b=>b.disabled));}else assert.equal(plus.disabled,true);}finally{h.close();}
});


test('admin workspace saves meeting corrections without using the employee submission route',async()=>{
 const data=weeklyFixture();let saved,ordinary=0,fail=true;
 const h=await setup({workspaceSession:()=>({id:'admin-session',allowWrites:true}),saveWeekly:async()=>{ordinary++;},correctWeekly:async p=>{if(fail)throw Error('Correction failed');saved=p;data.records=[{positionId:'finance',revision:1,submittedRevision:1,draft:p.draft,submitted:p.draft}];}},data);
 try {await mine(h);assert.ok(button(h.d,'Save admin correction'));click(h.w,h.d.querySelector('[name="capacity"][value="capacity"]'));
 submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>h.d.body.textContent.includes('Enter a reason'));assert.equal(ordinary,0);
 change(h.w,h.d.querySelector('[name="adminCorrectionReason"]'),'Late report in the wrong week');change(h.w,h.d.querySelector('[name="note"]'),'Meeting context');
 submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>h.d.body.textContent.includes('Correction failed'));assert.equal(h.d.querySelector('[name="note"]').value,'Meeting context');
 fail=false;submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>saved && !h.d.querySelector('[data-refresh]').disabled);
 assert.equal(saved.action,'save');assert.equal(saved.week,data.week);assert.equal(saved.userId,'finance');assert.equal(saved.expectedRevision,0);assert.equal(ordinary,0);assert.match(h.d.body.textContent,/No submission credit awarded/);
 }finally{h.close();}
});

test('admin can copy another week, remove a priority, and save to the selected week',async()=>{
 const data=weeklyFixture(),source={...structuredClone(data),week:'2026-09-21',records:[{positionId:'finance',submitted:{capacity:'capacity',note:'From wrong week',entries:[{...priority('Keep'),supportType:'neither',objectiveId:''},{...priority('Remove'),supportType:'neither',objectiveId:''}]}}]};let saved;
 const h=await setup({workspaceSession:()=>({id:'admin-session',allowWrites:true}),weekly:async week=>structuredClone(week===source.week?source:data),correctWeekly:async p=>{saved=p;}},data);
 try{await mine(h);change(h.w,h.d.querySelector('input[type="date"]:not(#weekly-week)'),source.week);click(h.w,button(h.d,'Load priorities from week'));await until(()=>h.d.querySelectorAll('[data-field="title"]').length===2);
 assert.equal(h.d.querySelector('#weekly-week').value,data.week);const remove=[...h.d.querySelectorAll('button')].filter(b=>/Remove priority/.test(b.textContent));assert.equal(remove.length,2);click(h.w,remove[1]);
 change(h.w,h.d.querySelector('[name="adminCorrectionReason"]'),'Filed one week late');submit(h.w,h.d.querySelector('#weekly-form'));await until(()=>saved);
 assert.equal(saved.week,data.week);assert.equal(saved.draft.entries.length,1);assert.equal(saved.draft.entries[0].title,'Keep');assert.notEqual(saved.draft.entries[0].id,'Keep');assert.equal(source.records[0].submitted.entries.length,2);
 }finally{h.close();}
});

test('admin deletion requires a reason and confirmation and retains failures for retry',async()=>{
 const data=weeklyFixture(),doc={capacity:'capacity',entries:[{...priority('Mistaken priority'),supportType:'neither',objectiveId:''}]};data.records=[{positionId:'finance',revision:7,submittedRevision:7,draft:doc,submitted:doc}];let saved,fail=true;
 const h=await setup({workspaceSession:()=>({id:'session',allowWrites:true}),correctWeekly:async p=>{if(fail)throw Error('Delete failed');saved=p;data.records=[{positionId:'finance',revision:8,draft:{capacity:'',note:'',entries:[]},submitted:null}];}},data);
 try{click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>button(h.d,'Delete weekly priorities')&&!button(h.d,'Delete weekly priorities').disabled);click(h.w,button(h.d,'Delete weekly priorities'));await until(()=>h.d.body.textContent.includes('Enter a reason'));
 change(h.w,h.d.querySelector('[name="adminCorrectionReason"]'),'Duplicate in wrong week');h.w.confirm=()=>false;click(h.w,button(h.d,'Delete weekly priorities'));assert.equal(saved,undefined);
 h.w.confirm=()=>true;click(h.w,button(h.d,'Delete weekly priorities'));await until(()=>h.d.body.textContent.includes('Delete failed'));assert.match(h.d.body.textContent,/Mistaken priority/);
 fail=false;click(h.w,button(h.d,'Delete weekly priorities'));await until(()=>saved&&!h.d.body.textContent.includes('Mistaken priority'));assert.equal(saved.action,'delete');assert.equal(saved.expectedRevision,7);assert.equal(saved.userId,'finance');
 }finally{h.close();}
});
for(const mode of ['ordinary','view-only'])test('admin corrections unavailable to '+mode+' workspace',async()=>{
 const h=await setup(mode==='view-only'?{workspaceSession:()=>({allowWrites:false})}:{});try{await mine(h);assert.equal(button(h.d,'Save admin correction'),undefined);assert.equal(button(h.d,'Delete weekly priorities'),undefined);assert.equal(h.d.querySelector('[name="adminCorrectionReason"]'),null);}finally{h.close();}
});


test('admin priority modal requires a reason and saves without employee submission credit',async()=>{
 const data=weeklyFixture(),doc={capacity:'capacity',note:'',entries:[{...priority('Existing'),supportType:'neither',objectiveId:''}]};data.records=[{positionId:'finance',revision:1,submittedRevision:1,draft:doc,submitted:doc}];let saved,ordinary=0;
 const h=await setup({workspaceSession:()=>({allowWrites:true}),saveWeekly:async()=>{ordinary++;},correctWeekly:async p=>{saved=p;data.records[0]={...data.records[0],draft:p.draft,submitted:p.draft,revision:2,submittedRevision:2};}},data);
 try{click(h.w,h.d.querySelector('[data-view="mine"]'));await until(()=>h.d.querySelector('[aria-label="Add priority"]')&&!h.d.querySelector('[aria-label="Add priority"]').disabled);click(h.w,h.d.querySelector('[aria-label="Add priority"]'));await until(()=>h.d.querySelector('#weekly-priority-modal'));
 change(h.w,h.d.querySelector('[data-field="title"]'),'Admin addition');change(h.w,h.d.querySelector('[data-field="desiredResult"]'),'Ready for meeting');submit(h.w,h.d.querySelector('#weekly-priority-modal'));await until(()=>h.d.body.textContent.includes('Enter a reason'));
 change(h.w,h.d.querySelector('[name="modalCorrectionReason"]'),'Late report correction');submit(h.w,h.d.querySelector('#weekly-priority-modal'));await until(()=>saved&&!h.d.querySelector('[role="dialog"]'));assert.equal(ordinary,0);assert.equal(saved.action,'save');assert.equal(saved.draft.entries.length,2);assert.equal(saved.draft.entries[0].title,'Existing');
 }finally{h.close();}
});

test('submitted card opens the matching draft by ID while action details remain independent',async()=>{
 const data=weeklyFixture(),first=priority('First'),second={...priority('Second'),tasks:[{id:'task',title:'Prepare',status:'open'}]};
 data.records=[{positionId:'finance',revision:2,draft:{capacity:'enterprise',entries:[{...second,title:'Revised second'},first]},submitted:{capacity:'enterprise',entries:[first,second]}}];
 const h=await setup({},data);
 try{
  click(h.w,h.d.querySelector('[data-view="mine"]'));
  await until(()=>h.d.querySelector('[aria-label="Edit priority Second"]'));
  const card=h.d.querySelector('[data-priority-id="Second"]');
  click(h.w,card.querySelector('summary'));
  assert.ok(!h.d.querySelector('#weekly-form'));
  click(h.w,card.querySelector('.priority-result'));
  await until(()=>h.d.activeElement?.value==='Revised second');
  assert.equal(h.d.querySelectorAll('.weekly-edit-priority').length,0);
 }finally{h.close();}
});

test('weekly selectors put primary department before co-owned work without ranking labels',async()=>{
 const data=weeklyFixture();
 data.userId='finance';
 data.workplanContext={tactics:[{id:'fin',department:'Finance',objectiveId:'b',objectiveTitle:'Finance initiative',ownerIds:[]},{id:'cr',department:'Community Relations',objectiveId:'a',objectiveTitle:'Community initiative',ownerIds:['other','finance']}]};
 const h=await setup({},data);
 try{
  await mine(h);click(h.w,h.d.querySelector('[name="capacity"][value="capacity"]'));click(h.w,h.d.querySelector('[data-add]'));
  const select=[...h.d.querySelectorAll('select')].find(s=>s.textContent.includes('All initiatives'));
  assert.deepEqual([...select.options].map(o=>o.value),['','b','a']);
  const menu=openDepartmentMenu(h);
  assert.deepEqual([...menu.querySelectorAll('.MuiListSubheader-root')].map(n=>n.textContent),['Finance','Community Relations']);
  assert.deepEqual([...menu.querySelectorAll('[role="option"][data-value]')].map(o=>o.dataset.value),['','fin','cr']);
 }finally{h.close();}
});
