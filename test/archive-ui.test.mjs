import test from 'node:test';
import assert from 'node:assert/strict';
import {mount,until,change} from './react-workspace-helpers.mjs';
test('React archive offers Q1/Q2 and escapes read-only notes',async()=>{
 const h=await mount('Archive',{adminArchive:async()=>[{id:'one',period:'2026-Q1',content:{title:'<img src=x onerror=alert(1)>',positionTitles:['Director'],progressNote:'Historical progress',reportedFacts:[{name:'Total',value:2,unit:'units',basis:'Reported'}]}}]});try{await until(()=>h.d.body.textContent.includes('Historical progress'));assert.equal(h.d.querySelectorAll('option').length,2);assert.equal(h.d.querySelector('img'),null);assert.match(h.d.body.textContent,/<img/);assert.match(h.d.body.textContent,/Read-only/);assert.equal(h.d.querySelector('[type="number"]'),null);}finally{h.close();}
});
test('archive access errors never retain records from the previous quarter',async()=>{
 const h=await mount('Archive',{adminArchive:async period=>{if(period==='2026-Q2')throw new Error('Permission denied');return [{id:'one',period,content:{title:'Q1 private record',positionTitles:[]}}];}});try{await until(()=>h.d.body.textContent.includes('Q1 private record'));change(h.w,h.d.querySelector('[name="period"]'),'2026-Q2');await until(()=>h.d.body.textContent.includes('Permission denied'));assert.doesNotMatch(h.d.body.textContent,/Q1 private record/);}finally{h.close();}
});
