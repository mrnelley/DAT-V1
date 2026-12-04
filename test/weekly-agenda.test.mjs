import test from 'node:test';
import assert from 'node:assert/strict';
import {currentAgendaWeek,mondayFor,teamAgreements} from '../src/workspace/agenda.js';
import {mount,until,click,change,submit,button,weeklyFixture} from './react-workspace-helpers.mjs';
const field=(d,label)=>{const l=[...d.querySelectorAll('label')].find(n=>n.textContent.replace(/\s*\*$/,'')===label);return l && d.getElementById(l.htmlFor);};
const week=currentAgendaWeek();
const action={kind:'weekly',week,userId:'person',priorityId:'priority',taskId:'task',title:'Prepare briefing',owner:'ops',due:week,status:'open',note:'',reportRevision:3,revision:0};
const fixture=(overrides={})=>({week,isCurrentWeek:true,canEdit:true,canVote:true,revision:0,content:{},facilitator:'Kim',defaultFacilitator:'Kim',nextFacilitator:'Meg',actions:[action],positions:[{id:'ops',title:'Operations manager'}],poll:{count:0,average:null,myRating:null,distribution:{}},...overrides});
const storeFor=(data=fixture(),overrides={})=>({agenda:async()=>structuredClone(data),quarterly:async date=>({quarterStart:date,quarterLabel:'Q4 2026',canEdit:true,theme:{title:'Deliver together',revision:1}}),scorecards:async()=>({metrics:[],observations:[]}),commitments:async()=>({canEdit:true,items:[{id:'c',title:'Finish launch',goal:'100%',owner:'Kim',support:'OLT',standing:'On track',sourceStanding:'On track',completed:false,revision:2,metricIds:[]}]}),saveAgenda:async()=>{},saveAgendaAction:async()=>{},rateAgenda:async()=>{},saveCommitment:async()=>{},...overrides});
test('agenda week uses Eastern Monday across midnight, Sunday and DST boundaries',()=>{
 assert.equal(currentAgendaWeek(new Date('2026-12-07T04:59:00Z')),'2026-11-30');
 assert.equal(currentAgendaWeek(new Date('2026-12-07T05:00:00Z')),'2026-12-07');
 assert.equal(currentAgendaWeek(new Date('2027-03-15T03:59:00Z')),'2027-03-08');
 assert.equal(currentAgendaWeek(new Date('2027-03-15T04:00:00Z')),'2027-03-15');
 assert.equal(mondayFor('2027-01-03'),'2026-12-28');
});
test('Weekly nests Agenda on current week without changing the tracker planning default',async()=>{
 const requested=[],data=fixture(),store=storeFor(data,{weekly:async date=>{requested.push(['tracker',date]);return weeklyFixture();},agenda:async date=>{requested.push(['agenda',date]);return data;}});
 const h=await mount('Weekly',store);
 try{await until(()=>button(h.d,'Agenda'));click(h.w,button(h.d,'Agenda'));await until(()=>h.d.querySelector('.agenda-agreements'));
 assert.equal(requested.find(([type])=>type==='tracker')[1],undefined);assert.equal(requested.find(([type])=>type==='agenda')[1],week);
 assert.deepEqual([...h.d.querySelectorAll('.agenda-agreements li strong')].map(n=>n.textContent),teamAgreements);
 assert.match(h.d.body.textContent,/OPERATIONAL LEADERSHIP TEAM MEETING/);assert.match(h.d.body.textContent,/Team Building – Kim/);assert.match(h.d.body.textContent,/Next week: Meg/);
 assert.match(h.d.body.textContent,/only for the current week/);
 await until(()=>h.d.querySelector('.must-get-dones table'));
 assert.deepEqual([...h.d.querySelectorAll('.must-get-dones th')].map(n=>n.textContent),['Priority','Goal','Current Status','Owner','Support']);
 assert.match(h.d.querySelector('.must-get-dones h2').textContent,/Must Get Dones — Deliver together/);
 }finally{h.close();}
});
test('agenda note failures retain edits, background refresh does not overwrite them and navigation protects them',async()=>{
 const data=fixture(),calls=[];let fail=true;
 const h=await mount('Weekly',storeFor(data,{weekly:async()=>weeklyFixture(),saveAgenda:async p=>{if(fail)throw Error('Save unavailable');calls.push(p);data.content=p.content;data.revision++;}}));
 try{click(h.w,button(h.d,'Agenda'));await until(()=>button(h.d,'Edit notes'));click(h.w,button(h.d,'Edit notes'));
 change(h.w,field(h.d,'Notes'),'Thank you for the resident support');
 h.w.dispatchEvent(new h.w.Event('focus'));await new Promise(r=>setTimeout(r,80));assert.equal(field(h.d,'Notes').value,'Thank you for the resident support');
 h.w.confirm=()=>false;click(h.w,button(h.d,'Weekly tracker'));assert.ok(h.d.querySelector('.meeting-agenda'));
 submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>h.d.querySelector('[role="dialog"] [role="alert"]'));assert.equal(field(h.d,'Notes').value,'Thank you for the resident support');
 fail=false;submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>!h.d.querySelector('[role="dialog"]'));assert.equal(calls[0].week,week);assert.equal(calls[0].content.gratitude,'Thank you for the resident support');assert.equal(calls[0].expectedRevision,0);
 }finally{h.close();}
});
test('agenda updates source action identity and shares quarterly standing updates',async()=>{
 const calls=[],h=await mount('Agenda',storeFor(fixture(),{saveAgendaAction:async p=>calls.push(p),saveCommitment:async p=>calls.push(p)}));
 try{await until(()=>button(h.d,'Edit action item'));click(h.w,button(h.d,'Edit action item'));change(h.w,field(h.d,'What'),'Updated briefing');change(h.w,field(h.d,'Status update'),'Ready for review');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>calls.length===1 && !h.d.querySelector('[role="dialog"]'));
 assert.equal(calls[0].kind,'weekly');assert.equal(calls[0].taskId,'task');assert.equal(calls[0].reportRevision,3);assert.equal(calls[0].title,'Updated briefing');
 await until(()=>button(h.d,'Edit standing'));click(h.w,button(h.d,'Edit standing'));change(h.w,field(h.d,'Current standing'),'Launched');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>calls.length===2 && !h.d.querySelector('[role="dialog"]'));assert.equal(calls[1].action,'standing');assert.equal(calls[1].id,'c');
 }finally{h.close();}
});
test('past agendas and read-only sessions hide action editing and voting',async()=>{
 for(const [isCurrentWeek,allowWrites] of [[false,true],[true,false]]){
  const h=await mount('Agenda',storeFor(fixture({isCurrentWeek,canVote:isCurrentWeek}),{workspaceSession:()=>({allowWrites})}));
  try{await until(()=>h.d.querySelector('.agenda-poll'));assert.equal(button(h.d,'Edit action item'),undefined);assert.equal(button(h.d,'Add action item'),undefined);assert.equal(button(h.d,'Submit rating'),undefined);if(!allowWrites)assert.equal(button(h.d,'Edit facilitator'),undefined);}finally{h.close();}
 }
});
test('meeting poll submits a rating then renders its live aggregate without inventing zero scores',async()=>{
 const data=fixture(),calls=[],h=await mount('Agenda',storeFor(data,{rateAgenda:async p=>{calls.push(p);data.poll={count:2,average:8.5,myRating:9,distribution:{8:1,9:1}};}}));
 try{await until(()=>field(h.d,'Your meeting rating'));assert.match(h.d.querySelector('.agenda-poll-summary').textContent,/—/);change(h.w,field(h.d,'Your meeting rating'),'9');submit(h.w,h.d.querySelector('.agenda-poll form'));await until(()=>h.d.querySelector('.agenda-poll-summary').textContent.includes('8.5'));
 assert.equal(calls[0].week,week);assert.equal(calls[0].rating,9);assert.match(h.d.querySelector('.agenda-poll-summary').textContent,/2 responses/);assert.match(h.d.querySelector('.agenda-rating-bars').getAttribute('aria-label'),/8: 1, 9: 1/);
 }finally{h.close();}
});
