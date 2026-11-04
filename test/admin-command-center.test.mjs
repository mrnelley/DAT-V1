import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,change,click,submit,button,rosterFixture,basicStore,tick} from './react-workspace-helpers.mjs';
async function setup(overrides={}) {
 const roster=rosterFixture(),workspace={teams:[],properties:[],features:[],audit:[]},calls=[];
 const store=basicStore({members:async()=>structuredClone(roster),adminWorkspace:async()=>structuredClone(workspace),manageUser:async p=>{calls.push({type:'create',payload:p});roster.members.push({userId:'created',email:p.email,positionTitle:'Director',roles:[],departments:['Finance'],positions:p.positionIds,active:true,confirmed:false});return {userId:'created'};},saveTeam:async p=>{calls.push({type:'team',payload:p});workspace.teams.push({...p,id:'team',revision:1});},saveProperty:async p=>{calls.push({type:'property',payload:p});workspace.properties.push({...p,id:'property',revision:1});},setFeature:async(userId,key,value)=>{calls.push({type:'feature',userId,key,value});workspace.features=key==='*'?[]:[{userId,key,enabled:value}];},adminRecords:async()=>[],...overrides});
 const h=await mount('Admin',store);await until(()=>h.d.querySelector('#admin-user'));return {...h,calls,store,roster,workspace};
}
const tab=async(h,key)=>{click(h.w,h.d.querySelector(`[data-admin-tab="${key}"]`));await until(()=>h.d.querySelector('#admin-panel-'+key));await tick();};
test('all ten Admin sections remain available and connecting a person sends only selected positions',async()=>{
 const h=await setup();try{assert.equal(h.d.querySelectorAll('[data-admin-tab]').length,10);change(h.w,h.d.querySelector('#create-user-form [name="email"]'),'person@example.invalid');click(h.w,h.d.querySelector('[name="positionIds"]'));submit(h.w,h.d.querySelector('#create-user-form'));await until(()=>h.d.querySelector('#admin-user').value==='created');assert.deepEqual([...h.calls[0].payload.positionIds],['finance']);assert.ok(h.calls[0].payload.requestId);assert.ok(h.d.querySelector('#send-invitation'));assert.match(h.d.body.textContent,/Person connected/);}finally{h.close();}
});
test('uncertain account creation retries preserve the same request ID and values',async()=>{
 const seen=[],h=await setup({manageUser:async p=>{seen.push(p);throw new Error('Network response unavailable');}});try{change(h.w,h.d.querySelector('#create-user-form [name="email"]'),'person@example.invalid');click(h.w,h.d.querySelector('[name="positionIds"]'));submit(h.w,h.d.querySelector('#create-user-form'));await until(()=>h.d.body.textContent.includes('Network response'));submit(h.w,h.d.querySelector('#create-user-form'));await until(()=>seen.length===2);assert.equal(seen[0].requestId,seen[1].requestId);assert.equal(h.d.querySelector('[name="email"]').value,'person@example.invalid');}finally{h.close();}
});
test('team members and property ownership use the existing store contracts',async()=>{
 const h=await setup();try{await tab(h,'teams');click(h.w,button(h.d,'Create team'));change(h.w,h.d.querySelector('[name="name"]'),'Finance working group');click(h.w,h.d.querySelector('[name="members"]'));submit(h.w,h.d.querySelector('form'));await until(()=>h.d.querySelector('[data-team]') && !h.d.querySelector('form'));await tick();assert.deepEqual([...h.calls[0].payload.members],['admin']);await tab(h,'properties');click(h.w,button(h.d,'Add property'));change(h.w,h.d.querySelector('[name="name"]'),'New property');change(h.w,h.d.querySelector('[name="units"]'),'0');change(h.w,h.d.querySelector('[name="managerId"]'),'admin');submit(h.w,h.d.querySelector('form'));await until(()=>h.d.querySelector('[data-property]'));assert.equal(h.calls[1].payload.units,'0');assert.equal(h.calls[1].payload.managerId,'admin');}finally{h.close();}
});
test('feature overrides reset correctly and empty records disable export',async()=>{
 const h=await setup();try{await tab(h,'features');change(h.w,h.d.querySelector('[data-feature="annual"]'),'false');await until(()=>h.d.body.textContent.includes('Visibility saved'));assert.equal(h.calls[0].key,'annual');assert.equal(h.calls[0].value,false);click(h.w,h.d.querySelector('#reset-features'));await until(()=>h.d.body.textContent.includes('Position defaults restored'));assert.equal(h.calls[1].key,'*');assert.equal(h.calls[1].value,null);await tab(h,'records');await until(()=>h.d.body.textContent.includes('No records match'));assert.equal(button(h.d,'Export this page').disabled,true);}finally{h.close();}
});
test('unsaved Admin forms block section changes and release the guard after unmount',async()=>{
 const h=await setup();try{await tab(h,'teams');click(h.w,button(h.d,'Create team'));change(h.w,h.d.querySelector('[name="name"]'),'Unsaved team');h.w.confirm=()=>false;click(h.w,h.d.querySelector('[data-admin-tab="properties"]'));assert.ok(h.d.querySelector('#admin-panel-teams'));h.w.confirm=()=>true;await tab(h,'properties');h.w.confirm=()=>false;await tab(h,'users');assert.ok(h.d.querySelector('#admin-user'));}finally{h.close();}
});
test('annual target saves its comparison and expected revision',async()=>{
 let saved;const h=await setup({targets:async()=>[],saveTarget:async p=>{saved=p;}});try{await tab(h,'targets');await until(()=>h.d.querySelector('#target-form'));change(h.w,h.d.querySelector('[name="operator"]'),'lte');change(h.w,h.d.querySelector('#target-form [name="value"]'),'42');submit(h.w,h.d.querySelector('#target-form'));await until(()=>saved);assert.equal(saved.operator,'lte');assert.equal(saved.value,42);assert.equal(saved.expectedRevision,null);}finally{h.close();}
});

