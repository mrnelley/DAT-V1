import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,change,click,submit,button,tick} from './react-workspace-helpers.mjs';
const fixture=()=>({positions:[{id:'a',title:'Finance lead',department:'Finance',roles:['director'],features:{annual:false},read_scorecards:true,active:true,revision:3,occupants:[{userId:'person'}]}],metrics:[],grants:[]});
const props={roster:{departments:['Finance']},refreshRoster:async()=>{}};
test('position deletion preserves occupants, archives with revision, and supports restoration',async()=>{
 const data=fixture();let saved;const h=await mount('Positions',{positions:async()=>structuredClone(data),savePosition:async p=>{saved=p;Object.assign(data.positions[0],p,{read_scorecards:p.readScorecards,revision:data.positions[0].revision+1});return data.positions[0];}},props);try{await until(()=>h.d.querySelector('[data-position]'));click(h.w,h.d.querySelector('[data-position]'));h.w.confirm=()=>false;click(h.w,h.d.querySelector('#delete-position'));await tick();assert.equal(saved,undefined);h.w.confirm=()=>true;click(h.w,h.d.querySelector('#delete-position'));await until(()=>h.d.body.textContent.includes('Position deleted') && !h.d.querySelector('#position-form'));await tick();assert.equal(saved.active,false);assert.equal(saved.expectedRevision,3);assert.equal(saved.readScorecards,true);assert.equal(data.positions[0].occupants.length,1);assert.equal(h.d.querySelector('[data-position]'),null);click(h.w,h.d.querySelector('input[type="checkbox"]'));click(h.w,h.d.querySelector('[data-position]'));assert.equal(h.d.querySelector('#delete-position'),null);click(h.w,h.d.querySelector('[name="active"]'));submit(h.w,h.d.querySelector('#position-form'));await until(()=>saved.active===true);await until(()=>!h.d.querySelector('#position-form'));click(h.w,h.d.querySelector('[data-position]'));assert.ok(h.d.querySelector('#delete-position'));assert.equal(saved.expectedRevision,4);}finally{h.close();}
});
test('failed archive preserves the editor and permits retry',async()=>{
 const h=await mount('Positions',{positions:async()=>fixture(),savePosition:async()=>{throw new Error('Position changed; reload before saving');}},props);try{await until(()=>h.d.querySelector('[data-position]'));click(h.w,h.d.querySelector('[data-position]'));click(h.w,h.d.querySelector('#delete-position'));await until(()=>h.d.body.textContent.includes('Position changed'));assert.equal(h.d.querySelector('#position-form fieldset').disabled,false);}finally{h.close();}
});
test('a vacant position is configured with roles and visibility without an email or account',async()=>{
 const data={positions:[],metrics:[],grants:[]};let saved;const h=await mount('Positions',{positions:async()=>structuredClone(data),savePosition:async p=>{saved=p;const row={...p,id:'permanent',revision:1,occupants:[],read_scorecards:p.readScorecards};data.positions.push(row);return row;}},props);try{await until(()=>h.d.querySelector('#new-position'));click(h.w,h.d.querySelector('#new-position'));assert.equal(h.d.querySelector('[type="email"]'),null);change(h.w,h.d.querySelector('[name="title"]'),'Finance lead');click(h.w,h.d.querySelector('[name="departments"][value="Finance"]'));change(h.w,h.d.querySelector('[name="feature-annual"]'),'false');click(h.w,h.d.querySelector('[name="roles"][value="olt"]'));click(h.w,h.d.querySelector('[name="roles"][value="director"]'));submit(h.w,h.d.querySelector('#position-form'));await until(()=>h.d.body.textContent.includes('Position saved'));assert.equal(saved.features.annual,false);assert.ok(saved.roles.includes('olt')&&saved.roles.includes('director'));assert.equal('email' in saved,false);assert.match(h.d.body.textContent,/Vacant/);}finally{h.close();}
});
test('KPI governance shows department heads without blanket Admin or position write grants',async()=>{
 const data={positions:[{id:'head',title:'Finance head',active:true,roles:['elt'],head_departments:['Finance']},{id:'admin',title:'System Admin',active:true,roles:['admin'],head_departments:[]}]};
 const h=await mount('MetricGovernance',{positions:async()=>data},props);try{await until(()=>h.d.querySelector('tbody tr'));assert.equal(h.d.querySelectorAll('tbody tr').length,1);assert.match(h.d.body.textContent,/Finance head/);assert.match(h.d.body.textContent,/System Admin alone does not grant KPI editing/);assert.equal(h.d.querySelector('[name="write"]'),null);}finally{h.close();}
});

test('department associations are independent of roles and head responsibility follows OLT/ELT eligibility',async()=>{
 const data=fixture();data.positions[0].roles=['staff'];let saved;
 const h=await mount('Positions',{positions:async()=>data,savePosition:async p=>{saved=p;return {id:'a'};}},{roster:{departments:['Finance','Community Relations']},refreshRoster:async()=>{}});
 try{await until(()=>h.d.querySelector('[data-position]'));click(h.w,h.d.querySelector('[data-position]'));
 const head=d=>h.d.querySelector('[name="headDepartments"][value="'+d+'"]');
 assert.equal(head('Finance').disabled,true);click(h.w,h.d.querySelector('[name="departments"][value="Community Relations"]'));
 click(h.w,h.d.querySelector('[name="roles"][value="olt"]'));click(h.w,head('Finance'));click(h.w,head('Community Relations'));
 click(h.w,h.d.querySelector('[name="departments"][value="Finance"]'));assert.equal(head('Finance').checked,false);assert.equal(head('Finance').disabled,true);
 click(h.w,h.d.querySelector('[name="roles"][value="olt"]'));assert.equal(head('Community Relations').checked,false);assert.equal(head('Community Relations').disabled,true);
 submit(h.w,h.d.querySelector('#position-form'));await until(()=>!h.d.querySelector('[role="dialog"]'));
 assert.deepEqual([...saved.departments],['Community Relations']);assert.deepEqual([...saved.headDepartments],[]);assert.equal(saved.department,'Community Relations');
 }finally{h.close();}
});
test('a nested department modal preserves the position draft and never submits its parent form',async()=>{
 let positionSaves=0,refreshes=0;const h=await mount('Positions',{positions:async()=>fixture(),saveDepartment:async p=>({name:p.name}),savePosition:async()=>{positionSaves++;return {id:'a'};}},{...props,refreshRoster:async()=>{refreshes++;}});
 try{await until(()=>h.d.querySelector('[data-position]'));click(h.w,h.d.querySelector('[data-position]'));change(h.w,h.d.querySelector('[name="title"]'),'Retained position draft');
 click(h.w,h.d.querySelector('#position-form [aria-label="Create department"]'));assert.equal(h.d.querySelectorAll('[role="dialog"]').length,2);
 const modal=()=>[...h.d.querySelectorAll('[role="dialog"]')].at(-1);change(h.w,modal().querySelector('input'),'New Department');submit(h.w,modal().querySelector('form'));
 await until(()=>h.d.querySelectorAll('[role="dialog"]').length===1);assert.equal(positionSaves,0);assert.equal(refreshes,1);assert.equal(h.d.querySelector('[name="title"]').value,'Retained position draft');
 assert.equal(h.d.querySelector('[name="department"]').value,'Finance');
 h.w.confirm=()=>false;click(h.w,h.d.querySelector('[aria-label="Close editor"]'));assert.ok(h.d.querySelector('#position-form'));
 h.w.confirm=()=>true;click(h.w,h.d.querySelector('[aria-label="Close editor"]'));await until(()=>!h.d.querySelector('[role="dialog"]'));
 }finally{h.close();}
});
