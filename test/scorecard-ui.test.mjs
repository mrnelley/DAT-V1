import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,change,click,submit,button,basicStore,rosterFixture,tick} from './react-workspace-helpers.mjs';
const data=()=>({metrics:[{id:'cash',name:'Days cash',scope:'enterprise',ownerDepartments:['Finance'],planned:true,annualObjectiveId:'goal',aggregation:'latest',visualization:'line',unit:'days',target:{operator:'gte',value:100}}],annualObjectives:[{id:'goal',year:2026,title:'Build resilience',strategic_objective_id:'strategy'}],strategicObjectives:[{id:'strategy',title:'Long-term financial strength'}],departments:['Finance'],observations:[{id:'result',metricId:'cash',period:'2026-09',observedOn:'2026-09-18',value:325,kind:'result',department:'Finance',description:'Bank balances'}]});
test('annual scorecard restores ten domains and opens KPI records from the card',async()=>{
 const h=await mount('App',basicStore({scorecards:async()=>data()}),{},'#annual');
 try{
  await until(()=>h.d.querySelectorAll('.scorecard-group').length===10);
  assert.equal(h.d.querySelectorAll('.health-signal').length,10);
  assert.equal(h.d.querySelector('.scorecard-drawer'),null);
  change(h.w,h.d.querySelector('#report-month'),'2026-09');
  await until(()=>h.d.querySelector('[data-measure="cash"] .kpi-current')?.textContent==='325 days');
  assert.doesNotMatch(h.d.body.textContent,/Bank balances/);
  h.d.querySelector('details.learn-card').open=true;
  click(h.w,h.d.querySelector('[data-measure="cash"]'));
  await until(()=>h.d.querySelector('.scorecard-drawer'));
  const drawer=h.d.querySelector('.scorecard-drawer');
  assert.match(drawer.textContent,/Build resilience/);assert.match(drawer.textContent,/Long-term financial strength/);
  assert.match(drawer.textContent,/Owners: Finance/);assert.match(drawer.textContent,/Bank balances/);
  assert.ok(drawer.querySelector('svg[role="img"]'));
 }finally{h.close();}
});
test('2030 restores the original strategy groups and exposes related records without ownership',async()=>{
 const fixture=data();
 fixture.metrics[0].id='finance-1';fixture.observations[0].metricId='finance-1';fixture.annualObjectives[0].strategic_measure_id='strategic-metric-10';
 const h=await mount('App',basicStore({scorecards:async()=>fixture}),{},'#strategic');
 try{
  await until(()=>h.d.querySelectorAll('.scorecard-group').length===5);
  assert.equal(h.d.querySelectorAll('.health-signal').length,5);
  assert.equal(h.d.querySelectorAll('[data-measure]').length,19);
  change(h.w,h.d.querySelector('#report-month'),'2026-09');
  await until(()=>h.d.querySelector('[data-measure="strategic-metric-10"].good'));
  click(h.w,h.d.querySelector('[data-measure="strategic-metric-10"]'));
  await until(()=>h.d.querySelector('.scorecard-drawer'));
  const drawer=h.d.querySelector('.scorecard-drawer');
  assert.match(drawer.textContent,/Linked annual goals and KPIs/);
  assert.match(drawer.textContent,/Bank balances/);assert.doesNotMatch(h.d.body.textContent,/Owners:/);
  click(h.w,drawer.querySelector('.linked'));
  assert.match(drawer.textContent,/How this KPI is measured/);assert.doesNotMatch(drawer.textContent,/Owners:/);
 }finally{h.close();}
});
test('React view-as updates navigation, restores Admin and never requests another login',async()=>{
 let selected=null,h;const roster=rosterFixture();h=await mount('App',basicStore({members:async()=>roster,workspaceSession:()=>selected,access:async()=>selected?{positionTitle:'Director',metrics:true,weekly:false,admin:false,features:{annual:false}}:{positionTitle:'Manager',metrics:true,weekly:true,admin:true},startWorkspace:async()=>{selected={name:'Director Name',email:'director@example.invalid',positionTitle:'Director',allowWrites:false};h.w.dispatchEvent(new h.w.Event('compass-workspace-changed'));},endWorkspace:async()=>{selected=null;h.w.dispatchEvent(new h.w.Event('compass-workspace-changed'));}}),{},'#admin');try{
 await until(()=>h.d.querySelector('#admin-user'));change(h.w,h.d.querySelector('#admin-user'),'admin');click(h.w,h.d.querySelector('#open-workspace'));await until(()=>h.d.querySelector('[data-measure]'));assert.match(h.d.querySelector('.account strong').textContent,/Director Name/);assert.equal(h.d.querySelector('[data-surface="admin"]'),null);assert.equal(h.d.querySelector('[data-surface="annual"]'),null);assert.match(h.d.querySelector('.workspace-banner').textContent,/View only/);click(h.w,button(h.d,'Return to my Admin workspace'));await until(()=>h.d.querySelector('#admin-user'));assert.equal(h.d.querySelector('#microsoft-signin'),null);
 }finally{h.close();}
});
test('profile edits persist and identity refresh preserves the profile component',async()=>{
 let name='Initial name',revision=0;const access=()=>({positionTitle:'Manager',positionId:'mei',admin:true,metrics:true,weekly:true,features:{myDashboard:true},profile:{displayName:name}});
 const store=basicStore({access:async()=>access(),myWorkspace:async()=>({access:access(),profile:{displayName:name,email:'person@example.invalid',bio:'',photo:null,revision},weekly:{week:'2026-09-14',records:[{positionId:'mei',draft:{entries:[{title:'Review measures',desiredResult:'Validated definitions',due:'2026-09-18',status:'good',tasks:[]}]}}]},properties:[{name:'College Avenue Apartments',street:'213 College Ave',city:'Lancaster',state:'PA',postal_code:'17603'}]}),saveProfile:async p=>{name=p.displayName;revision++;return {...p,revision};}});
 const h=await mount('App',store,{},'#learn');try{await until(()=>h.d.querySelector('[data-learn]'));click(h.w,h.d.querySelector('.profile-link'));await until(()=>h.d.querySelector('.property-locations'));const map=new URL(h.d.querySelector('.property-locations a').href);assert.equal(map.searchParams.get('query'),'213 College Ave, Lancaster, PA, 17603');click(h.w,h.d.querySelector('[data-workspace-section="profile"]'));const form=h.d.querySelector('#profile-form');change(h.w,form.querySelector('[name="displayName"]'),'Updated name');submit(h.w,form);await until(()=>h.d.body.textContent.includes('Profile saved.'));assert.equal(h.d.querySelector('.account strong').textContent,'Updated name');assert.equal(h.d.querySelector('#profile-form'),form);assert.equal(form.querySelector('[name="roles"]'),null);}finally{h.close();}
});
test('disabled dashboard direct link never fetches workspace records',async()=>{
 let called=false;const h=await mount('App',basicStore({myWorkspace:async()=>{called=true;}}),{},'#profile');try{await until(()=>h.d.body.textContent.includes('has not been enabled'));assert.equal(called,false);assert.equal(h.d.querySelector('.profile-link').disabled,true);}finally{h.close();}
});
test('React member overrides save and failed changes preserve the form',async()=>{
 const saves=[],roster=rosterFixture(),store=basicStore({members:async()=>structuredClone(roster),saveMember:async p=>{saves.push(p);throw new Error('Permission denied');}}),h=await mount('App',store,{},'#admin');try{await until(()=>h.d.querySelector('#admin-user'));change(h.w,h.d.querySelector('#admin-user'),'admin');change(h.w,h.d.querySelector('[name="readWeekly"]'),'false');submit(h.w,h.d.querySelector('#admin-form'));await until(()=>h.d.body.textContent.includes('Permission denied'));assert.equal(saves[0].readWeekly,false);assert.ok(saves[0].roles.includes('admin'));assert.equal(h.d.querySelector('[name="readWeekly"]').value,'false');}finally{h.close();}
});
test('signed-out root displays no fabricated values or private navigation',async()=>{
 const h=await mount('App',basicStore({session:async()=>null}));try{await until(()=>h.d.querySelector('#microsoft-signin'));assert.equal(h.d.querySelector('[data-surface="admin"]'),null);assert.equal(h.d.querySelectorAll('.metric').length,0);}finally{h.close();}
});
test('React Learn preserves catalog objectives and searchable dictionary',async()=>{
 const h=await mount('App',basicStore(),{},'#learn');try{await until(()=>h.d.querySelector('[data-learn="dictionary"]'));assert.match(h.d.body.textContent,/Advance Strategic Acquisitions/);click(h.w,h.d.querySelector('[data-learn="dictionary"]'));change(h.w,h.d.querySelector('#dictionary-search'),'Compass');assert.match(h.d.querySelector('#terms').textContent,/Compass/);}finally{h.close();}
});
test('cross-tab auth updates the React root and token refresh retains the current form',async()=>{
 let session=null,notify;const h=await mount('App',basicStore({session:async()=>session,onAuthChange:fn=>{notify=fn;return()=>{};},context:async()=>({positionTitle:'Manager',departments:['Finance'],writableDepartments:['Finance'],metricDefinitions:[{id:'cash',name:'Cash',department:'Finance'}],contributionCategories:[]}),list:async()=>[]}),{},'#metrics');try{await until(()=>h.d.querySelector('#microsoft-signin'));session={user:{id:'admin'}};notify('SIGNED_IN',session);await until(()=>h.d.querySelector('#metric-entry'));const form=h.d.querySelector('#metric-entry');change(h.w,form.querySelector('[name="description"]'),'Unsaved text');notify('TOKEN_REFRESHED',session);await tick();assert.equal(h.d.querySelector('#metric-entry'),form);assert.equal(form.querySelector('[name="description"]').value,'Unsaved text');session=null;notify('SIGNED_OUT',null);await until(()=>h.d.querySelector('#microsoft-signin'));assert.equal(h.d.querySelector('#metric-entry'),null);}finally{h.close();}
});
test('unassigned authenticated users retain retry and sign-out controls',async()=>{
 const h=await mount('App',basicStore({access:async()=>{throw new Error('No active assignment');},context:async()=>{throw new Error('No active assignment');}}));try{await until(()=>h.d.body.textContent.includes('No active assignment'));assert.ok(button(h.d,'Sign out'));assert.ok(button(h.d,'Try again'));assert.equal(h.d.querySelector('#microsoft-signin'),null);}finally{h.close();}
});
test('working-position switch invalidates pending screen data and updates access',async()=>{
 let current='a',h;h=await mount('App',basicStore({access:async()=>({positionId:current,positionTitle:current==='a'?'Director':'Staff',positions:[{id:'a',title:'Director'},{id:'b',title:'Staff'}],metrics:current==='a',scorecards:current==='a',weekly:current==='a'}),selectPosition:id=>{current=id;h.w.dispatchEvent(new h.w.Event('compass-position-changed'));}}),{},'#learn');try{await until(()=>h.d.querySelector('[data-learn]'));const select=h.d.querySelector('.account select');change(h.w,select,'b');await until(()=>h.d.querySelector('.account small').textContent.includes('Staff'));assert.equal(h.d.querySelector('[data-surface="metrics"]'),null);assert.equal(h.d.querySelector('#microsoft-signin'),null);}finally{h.close();}
});
