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
 try{await until(()=>h.d.querySelector('[data-deck-next]'));click(h.w,h.d.querySelector('[data-deck-next]'));await until(()=>h.d.querySelector('.agenda-agreements'));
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
 try{click(h.w,h.d.querySelector('[data-deck-next]'));await until(()=>h.d.querySelector('[data-agenda-notes=gratitude]'));assert.equal(button(h.d,'Edit notes'),undefined);
 change(h.w,field(h.d,'Notes'),'Thank you for the resident support');
 h.w.dispatchEvent(new h.w.Event('focus'));await new Promise(r=>setTimeout(r,80));assert.equal(field(h.d,'Notes').value,'Thank you for the resident support');
 h.w.confirm=()=>{throw Error('Sliding should preserve unsaved notes without a discard prompt');};click(h.w,h.d.querySelector('[data-deck-previous]'));assert.equal(h.d.querySelector('.weekly-deck').dataset.activePanel,'0');click(h.w,h.d.querySelector('[data-deck-next]'));assert.equal(field(h.d,'Notes').value,'Thank you for the resident support');
 submit(h.w,h.d.querySelector('[data-agenda-notes=gratitude]'));await until(()=>h.d.querySelector('[data-agenda-notes=gratitude] [role="alert"]'));assert.equal(field(h.d,'Notes').value,'Thank you for the resident support');
 fail=false;submit(h.w,h.d.querySelector('[data-agenda-notes=gratitude]'));await until(()=>!button(h.d,'Save notes'));assert.equal(calls[0].week,week);assert.equal(calls[0].content.gratitude,'Thank you for the resident support');assert.equal(calls[0].expectedRevision,0);
 }finally{h.close();}
});
test('agenda updates source action identity and shares quarterly standing updates',async()=>{
 const calls=[],h=await mount('Agenda',storeFor(fixture(),{saveAgendaAction:async p=>calls.push(p),saveCommitment:async p=>calls.push(p)}));
 try{await until(()=>h.d.querySelector('.agenda-edit-cell button'));click(h.w,h.d.querySelector('.agenda-edit-cell button'));change(h.w,field(h.d,'What'),'Updated briefing');change(h.w,field(h.d,'Status update'),'Ready for review');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>calls.length===1 && !h.d.querySelector('[role="dialog"]'));
 assert.equal(calls[0].kind,'weekly');assert.equal(calls[0].taskId,'task');assert.equal(calls[0].reportRevision,3);assert.equal(calls[0].title,'Updated briefing');
 await until(()=>button(h.d,'Edit standing'));click(h.w,button(h.d,'Edit standing'));change(h.w,field(h.d,'Current standing'),'Launched');submit(h.w,h.d.querySelector('[role="dialog"] form'));await until(()=>calls.length===2 && !h.d.querySelector('[role="dialog"]'));assert.equal(calls[1].action,'standing');assert.equal(calls[1].id,'c');
 }finally{h.close();}
});
test('past agendas and read-only sessions hide action editing and voting',async()=>{
 for(const [isCurrentWeek,allowWrites] of [[false,true],[true,false]]){
  const h=await mount('Agenda',storeFor(fixture({isCurrentWeek,canVote:isCurrentWeek}),{workspaceSession:()=>({allowWrites})}));
  try{await until(()=>h.d.querySelector('.agenda-poll'));assert.equal(h.d.querySelector('.agenda-edit-cell button'),null);assert.equal(h.d.querySelector('.agenda-action-editable'),null);assert.equal(button(h.d,'Add action item'),undefined);assert.equal(button(h.d,'Submit rating'),undefined);if(!allowWrites)assert.equal(button(h.d,'Edit facilitator'),undefined);}finally{h.close();}
 }
});
test('meeting poll submits a rating then renders its live aggregate without inventing zero scores',async()=>{
 const data=fixture(),calls=[],h=await mount('Agenda',storeFor(data,{rateAgenda:async p=>{calls.push(p);data.poll={count:2,average:8.5,myRating:9,distribution:{8:1,9:1}};}}));
 try{await until(()=>field(h.d,'Your meeting rating'));assert.match(h.d.querySelector('.agenda-poll-summary').textContent,/—/);change(h.w,field(h.d,'Your meeting rating'),'9');submit(h.w,h.d.querySelector('.agenda-poll form'));await until(()=>h.d.querySelector('.agenda-poll-summary').textContent.includes('8.5'));
 assert.equal(calls[0].week,week);assert.equal(calls[0].rating,9);assert.match(h.d.querySelector('.agenda-poll-summary').textContent,/2 responses/);assert.match(h.d.querySelector('.agenda-rating-bars').getAttribute('aria-label'),/8: 1, 9: 1/);
 }finally{h.close();}
});


test('inline note cards merge other saved cards and protect conflicting notes',async()=>{
 const data=fixture({content:{gratitude:'Original win',issues:'Original issue'}}),calls=[];
 const h=await mount('Agenda',storeFor(data,{saveAgenda:async p=>{calls.push(p);data.content=p.content;data.revision++;}}));
 try{await until(()=>h.d.querySelector('[data-agenda-notes=gratitude] textarea'));
 const card=key=>h.d.querySelector('[data-agenda-notes='+key+']'),note=key=>card(key).querySelector('textarea');
 assert.equal(h.d.querySelectorAll('[data-agenda-notes]').length,5);assert.equal(h.d.querySelector('[role="dialog"]'),null);
 change(h.w,note('gratitude'),'New win');change(h.w,note('issues'),'New issue');submit(h.w,card('gratitude'));await until(()=>calls.length===1&&!button(card('gratitude'),'Save notes'));
 assert.equal(note('issues').value,'New issue');submit(h.w,card('issues'));await until(()=>calls.length===2&&!button(card('issues'),'Save notes'));
 assert.equal(calls[1].expectedRevision,1);assert.equal(calls[1].content.gratitude,'New win');assert.equal(calls[1].content.issues,'New issue');
 change(h.w,note('gratitude'),'Local unsaved win');data.content.gratitude='Another editor win';data.revision++;h.w.dispatchEvent(new h.w.Event('focus'));await new Promise(r=>setTimeout(r,100));
 assert.equal(note('gratitude').value,'Local unsaved win');submit(h.w,card('gratitude'));await until(()=>card('gratitude').textContent.includes('another session'));assert.equal(calls.length,2);
 click(h.w,button(card('gratitude'),'Discard changes'));await until(()=>note('gratitude').value==='Another editor win');
 }finally{h.close();}
});

test('inline notes are read-only without agenda save permission',async()=>{
 for(const overrides of [{canEdit:false},{canEdit:true}]){
  const h=await mount('Agenda',storeFor(fixture(overrides),overrides.canEdit?{workspaceSession:()=>({allowWrites:false})}:{}));
  try{await until(()=>h.d.querySelector('[data-agenda-notes] textarea'));assert.ok([...h.d.querySelectorAll('[data-agenda-notes] textarea')].every(t=>t.readOnly || t.getAttribute('aria-hidden')==='true'));assert.equal(button(h.d,'Save notes'),undefined);}finally{h.close();}
 }
});


test('Weekly carousel preserves the reporting week and unsaved priority form across slides',async()=>{
 const requested=[],h=await mount('Weekly',storeFor(fixture(),{weekly:async date=>{requested.push(date);return {...weeklyFixture(),week:date || '2026-12-14'};}}));
 try{await until(()=>h.d.querySelector('#weekly-week'));assert.equal(h.d.querySelector('.weekly-deck').dataset.activePanel,'0');assert.match(h.d.querySelector('.weekly-hero h2').textContent,/Everyone/);assert.equal(button(h.d,'Weekly tracker'),undefined);
 change(h.w,h.d.querySelector('#weekly-week'),'2026-12-07');await until(()=>h.d.querySelector('#weekly-week').value==='2026-12-07'&&!h.d.querySelector('[data-refresh]').disabled);
 click(h.w,h.d.querySelector('[data-view=mine]'));await until(()=>h.d.querySelector('[name=note]'));change(h.w,h.d.querySelector('[name=note]'),'Keep my unsaved priority context');
 h.w.confirm=()=>{throw Error('Unexpected discard prompt');};click(h.w,h.d.querySelector('[data-deck-next]'));await until(()=>h.d.querySelector('[data-agenda-notes]'));assert.equal(h.d.querySelector('[data-deck-panel="0"]').getAttribute('aria-hidden'),'true');assert.ok(h.d.querySelector('[data-deck-panel="0"]').hasAttribute('inert'));
 const unload=new h.w.Event('beforeunload',{cancelable:true});h.w.dispatchEvent(unload);assert.equal(unload.defaultPrevented,true);
 click(h.w,h.d.querySelector('[data-deck-previous]'));assert.equal(h.d.querySelector('#weekly-week').value,'2026-12-07');assert.equal(h.d.querySelector('[name=note]').value,'Keep my unsaved priority context');assert.equal(h.d.querySelector('[data-deck-panel="1"]').getAttribute('aria-hidden'),'true');
 }finally{h.close();}
});

test('Weekly carousel supports keyboard arrows, bounded swipes and ignores fields',async()=>{
 const h=await mount('Weekly',storeFor(fixture(),{weekly:async()=>weeklyFixture()}));
 const touch=(target,x1,y1,x2,y2)=>{const start=new h.w.Event('touchstart',{bubbles:true});Object.defineProperty(start,'touches',{value:[{clientX:x1,clientY:y1}]});const end=new h.w.Event('touchend',{bubbles:true});Object.defineProperty(end,'changedTouches',{value:[{clientX:x2,clientY:y2}]});h.w.flushTest(()=>{target.dispatchEvent(start);target.dispatchEvent(end);});};
 try{await until(()=>h.d.querySelector('#weekly-week'));const deck=h.d.querySelector('.weekly-deck'),viewport=h.d.querySelector('.weekly-deck-viewport');assert.ok(h.d.querySelector('[data-deck-previous]').disabled);
 touch(viewport,350,200,120,210);assert.equal(deck.dataset.activePanel,'1');await until(()=>h.d.querySelector('[data-agenda-notes]'));assert.ok(h.d.querySelector('[data-deck-next]').disabled);
 touch(h.d.querySelector('[data-agenda-notes] textarea'),120,200,350,210);assert.equal(deck.dataset.activePanel,'1');touch(viewport,120,200,130,400);assert.equal(deck.dataset.activePanel,'1');
 h.w.flushTest(()=>h.d.querySelector('.weekly-deck-controls').dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true})));assert.equal(deck.dataset.activePanel,'0');
 h.w.flushTest(()=>h.d.querySelector('.weekly-deck-controls').dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})));assert.equal(deck.dataset.activePanel,'1');touch(viewport,120,200,350,210);assert.equal(deck.dataset.activePanel,'0');
 }finally{h.close();}
});

test('Weekly carousel blocks a pending save and an open dialog',async()=>{
 let complete;const h=await mount('Weekly',storeFor(fixture(),{weekly:async()=>weeklyFixture(),saveAgenda:()=>new Promise(resolve=>{complete=resolve;})}));
 try{click(h.w,h.d.querySelector('[data-deck-next]'));await until(()=>h.d.querySelector('[data-agenda-notes]'));change(h.w,field(h.d,'Notes'),'Saving now');submit(h.w,h.d.querySelector('[data-agenda-notes=gratitude]'));await until(()=>complete);
 click(h.w,h.d.querySelector('[data-deck-previous]'));assert.equal(h.d.querySelector('.weekly-deck').dataset.activePanel,'1');assert.match(h.d.querySelector('.weekly-deck-message').textContent,/Finish saving/);complete();await until(()=>!button(h.d,'Save notes'));
 click(h.w,button(h.d,'Edit facilitator'));await until(()=>h.d.querySelector('[role=dialog]'));click(h.w,h.d.querySelector('[data-deck-previous]'));assert.equal(h.d.querySelector('.weekly-deck').dataset.activePanel,'1');
 }finally{h.close();}
});

test('agenda separates review and due dates, and the editable row opens its own action',async()=>{
 const h=await mount('Agenda',storeFor(fixture({actions:[{...action,date:'2026-12-12',due:'2027-01-05'}]})));
 try{
  await until(()=>h.d.querySelector('.agenda-action-editable'));
  const row=h.d.querySelector('.agenda-action-editable');
  assert.deepEqual([...row.querySelectorAll('time')].map(t=>t.textContent),['DEC 12','Jan 5, 2027']);
  assert.match(row.cells[4].querySelector('button').getAttribute('aria-label'),/Prepare briefing/);
  click(h.w,row.cells[1].querySelector('strong'));
  await until(()=>field(h.d,'What'));
  assert.equal(field(h.d,'What').value,'Prepare briefing');
  assert.equal(field(h.d,'When').value,'2027-01-05');
 }finally{h.close();}
});

test('agenda copies the selected week and all action types without editor controls',async()=>{
 const data=fixture({actions:[{...action,due:'2027-01-05',note:'Review by Friday'},{kind:'meeting',id:'m',title:'Check budget',status:'complete',owner:'ops',due:week}]});
 const h=await mount('Agenda',storeFor(data));let copied;
 try{
  Object.defineProperty(h.w.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
  await until(()=>button(h.d,'Copy action items'));click(h.w,button(h.d,'Copy action items'));
  await until(()=>copied);
  assert.match(copied,/Prepare briefing[\s\S]*Operations manager[\s\S]*Jan 5, 2027[\s\S]*Review by Friday[\s\S]*Check budget[\s\S]*Complete/);
  assert.doesNotMatch(copied,/Edit action item/);
 }finally{h.close();}
});
