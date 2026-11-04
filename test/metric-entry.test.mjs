import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,change,click,submit,button,basicStore,tick} from './react-workspace-helpers.mjs';
const context={positionTitle:'Manager',departments:['Finance','Community Relations'],writableDepartments:['Finance','Community Relations'],metricDefinitions:[{id:'finance-5',name:'Excess cash',department:'Finance'},{id:'community-relations-1',name:'Contributed revenue',department:'Community Relations'}],contributionCategories:[{id:'individual',label:'Individual'}]};
test('React metric entry saves zero, corrects with revisions, and records contribution categories',async()=>{
 const entries=[],store=basicStore({context:async()=>context,list:async d=>entries.filter(e=>e.department===d),save:async p=>{const i=entries.findIndex(e=>e.id===p.id),row={...p,label:p.metricId,revision:(p.expectedRevision||0)+1};if(i<0)entries.push(row);else entries[i]=row;}});
 const h=await mount('MetricEntry',store),{w,d}=h;try{
 await until(()=>d.querySelector('[name="value"]'));change(w,d.querySelector('[name="value"]'),'0');change(w,d.querySelector('[name="description"]'),'Monthly assessment');submit(w,d.querySelector('form'));await until(()=>d.querySelector('[data-correct]'));
 assert.equal(entries[0].value,0);assert.equal(w.localStorage.length,0);click(w,d.querySelector('[data-correct]'));change(w,d.querySelector('[name="value"]'),'120');submit(w,d.querySelector('form'));await until(()=>entries[0].revision===2);await until(()=>button(d,'Save entry') && !button(d,'Save entry').disabled);
 change(w,d.querySelector('[name="department"]'),'Community Relations');await tick();change(w,d.querySelector('[name="value"]'),'250');change(w,d.querySelector('[name="description"]'),'Gift');submit(w,d.querySelector('form'));await until(()=>entries.length===2);assert.equal(entries[1].categoryId,'individual');assert.equal(entries[1].metricId,'community-relations-1');
 }finally{h.close();}
});
test('uncertain metric retry preserves the ID, entered text and error',async()=>{
 const seen=[],h=await mount('MetricEntry',basicStore({context:async()=>context,list:async()=>[],save:async p=>{seen.push(p);throw new Error('Connection interrupted');}})),{w,d}=h;try{
 await until(()=>d.querySelector('form'));change(w,d.querySelector('[name="value"]'),'5');change(w,d.querySelector('[name="description"]'),'Test');submit(w,d.querySelector('form'));await until(()=>d.body.textContent.includes('Connection interrupted'));submit(w,d.querySelector('form'));await until(()=>seen.length===2);assert.equal(seen[0].id,seen[1].id);assert.equal(d.querySelector('[name="description"]').value,'Test');
 }finally{h.close();}
});
test('read-only metric assignments and view-as sessions cannot save or offer corrections',async()=>{
 for(const viewAs of [false,true]){let saved=false;const h=await mount('MetricEntry',basicStore({context:async()=>({...context,writableDepartments:[]}),workspaceSession:()=>viewAs?{allowWrites:false}:null,list:async()=>[{id:'a',metricId:'finance-5',department:'Finance',label:'Cash',revision:1}],save:async()=>{saved=true;}}));try{await until(()=>h.d.querySelector('form'));assert.equal(button(h.d,'Save entry').disabled,true);assert.equal(h.d.querySelector('[data-correct]'),null);submit(h.w,h.d.querySelector('form'));await tick();assert.equal(saved,false);}finally{h.close();}}
});
test('signed-out callbacks display recovery beside Microsoft sign-in; provider failures permit retry',async()=>{
 let calls=0;const h=await mount('App',basicStore({session:async()=>null,signInProblem:()=> 'This sign-in link has expired.',signInMicrosoft:async()=>{calls++;throw new Error('Provider unavailable');}}));try{await until(()=>h.d.querySelector('#microsoft-signin'));assert.match(h.d.body.textContent,/expired/);assert.equal(h.d.querySelector('input[type="email"]'),null);click(h.w,h.d.querySelector('#microsoft-signin'));await until(()=>h.d.body.textContent.includes('Provider unavailable'));assert.equal(h.d.querySelector('#microsoft-signin').disabled,false);assert.equal(calls,1);assert.equal(h.d.querySelector('#metric-entry'),null);}finally{h.close();}
});
test('Microsoft redirect keeps the sign-in button disabled and requests no email',async()=>{
 let calls=0;const h=await mount('App',basicStore({session:async()=>null,signInMicrosoft:async()=>{calls++;}}));try{await until(()=>h.d.querySelector('#microsoft-signin'));click(h.w,h.d.querySelector('#microsoft-signin'));await tick();assert.equal(calls,1);assert.equal(h.d.querySelector('#microsoft-signin').disabled,true);assert.match(h.d.body.textContent,/Opening Microsoft/);}finally{h.close();}
});

