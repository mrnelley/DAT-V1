import {useCallback,useLayoutEffect,useMemo,useRef,useState} from 'react';
import ChevronLeft from '@mui/icons-material/esm/ChevronLeft.js';
import ChevronRight from '@mui/icons-material/esm/ChevronRight.js';
import {WorkspaceContext,useWorkspace} from './hooks.js';


const swipeExclusions='input,textarea,select,button,a,[contenteditable="true"],[role="dialog"],[role="slider"],.weekly-priority-list,.agenda-table-wrap,.review-table,.must-get-dones table';
export default function WeeklyDeck({priorities,agenda}) {
 return <DashboardDeck label="Weekly" titles={['Everyone’s priorities','Meeting agenda']} captions={['Plan the week','Run the meeting']} backLabel="Priorities" first={priorities} second={agenda}/>;
}

export function DashboardDeck({label,titles,captions=titles,backLabel=titles[0],first,second}) {
 const [active,setActive]=useState(0),[visited,setVisited]=useState(false),[message,setMessage]=useState('');
 const root=useRef(null),controls=useRef(null),guards=useRef(new Map()),touch=useRef(null),scroll=useRef([null,null]),pending=useRef(false);
 const move=next=>{
  if(next<0 || next>1 || next===active)return;
  if([...guards.current.values()].some(read=>read?.().busy) || document.querySelector('[role="dialog"]')){
   setMessage('Finish saving or close the open editor before switching views.');return;
  }
  scroll.current[active]=window.scrollY;
  // Move focus out of the outgoing panel before it becomes inert.
  controls.current?.focus({preventScroll:true});
  setMessage('');setVisited(true);setActive(next);pending.current=true;
 };
 useLayoutEffect(()=>{
  if(!pending.current)return;
  pending.current=false;
  const top=root.current.getBoundingClientRect().top+window.scrollY;
  window.scrollTo({top:scroll.current[active] ?? Math.min(window.scrollY,top),behavior:'instant'});
 },[active]);
 const startSwipe=event=>{
  touch.current=null;
  if(event.touches.length!==1 || event.target.closest(swipeExclusions) || window.getSelection()?.toString())return;
  const point=event.touches[0];
  if(point.clientX<24 || point.clientX>window.innerWidth-24)return;
  touch.current={x:point.clientX,y:point.clientY,at:Date.now()};
 };
 const endSwipe=event=>{
  const start=touch.current;touch.current=null;
  if(!start || event.changedTouches.length!==1)return;
  const point=event.changedTouches[0],dx=point.clientX-start.x,dy=point.clientY-start.y;
  if(Date.now()-start.at<900 && Math.abs(dx)>=80 && Math.abs(dx)>Math.abs(dy)*1.6 && Math.abs(dy)<60)move(active+(dx<0?1:-1));
 };
 return <section className="weekly-deck" ref={root} aria-label={label+' dashboard'} aria-roledescription="carousel" data-active-panel={active} data-visited={visited}>
  <header className="weekly-deck-header">
   <div className="weekly-deck-title"><span className="weekly-deck-eyebrow">{label} dashboard</span><span>{captions[active]}</span></div>
   <div className="weekly-deck-controls" ref={controls} role="group" tabIndex={-1} aria-label={label+' panels. Use the left and right arrow keys.'} onKeyDown={event=>{if(event.altKey || event.ctrlKey || event.metaKey)return;if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();move(active+(event.key==='ArrowRight'?1:-1));}}}>
    <button type="button" className="weekly-deck-arrow" data-deck-previous disabled={active===0} aria-label={'Previous panel: '+titles[0]} onClick={()=>move(0)}><ChevronLeft aria-hidden="true"/>{active===1 && <span>{backLabel}</span>}</button>
    <div className="weekly-deck-position" aria-hidden="true"><span className="weekly-deck-count">0{active+1}<span> / 02</span></span><span className="weekly-deck-marks"><i className={active===0?'is-current':''}/><i className={active===1?'is-current':''}/></span></div>
    <button type="button" className="weekly-deck-arrow" data-deck-next disabled={active===1} aria-label={'Next panel: '+titles[1]} onClick={()=>move(1)}>{active===0 && <span>{titles[1]}</span>}<ChevronRight aria-hidden="true"/></button>
   </div>
  </header>
  <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{message || titles[active]+', panel '+(active+1)+' of 2'}</p>
  {message && <p className="weekly-deck-message">{message}</p>}
  <div className="weekly-deck-viewport" onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={()=>{touch.current=null;}}>
   <DashboardPanel titles={titles} index={0} active={active===0} guards={guards}>{first}</DashboardPanel>
   {visited && <DashboardPanel titles={titles} index={1} active={active===1} guards={guards}>{second}</DashboardPanel>}
  </div>
 </section>;
}
function DashboardPanel({titles,index,active,guards,children}) {
 const workspace=useWorkspace(),local=useRef(new Set());
 const registerGuard=useCallback((guard,readState)=>{
  local.current.add(guard);guards.current.set(guard,readState);
  const unregister=workspace.registerGuard?.(guard,readState);
  return()=>{local.current.delete(guard);guards.current.delete(guard);unregister?.();};
 },[workspace.registerGuard,guards]);
 const canNavigate=useCallback(()=>[...local.current].every(guard=>guard()),[]);
 const context=useMemo(()=>({...workspace,registerGuard,canNavigate,weeklyPanelActive:active}),[workspace,registerGuard,canNavigate,active]);
 return <div className={'weekly-deck-slide'+(active?' is-active':'')} data-deck-panel={index} role="group" aria-roledescription="slide" aria-label={titles[index]+', '+(index+1)+' of 2'} aria-hidden={!active} {...(!active?{inert:''}:{})}>
  <WorkspaceContext.Provider value={context}>{children}</WorkspaceContext.Provider>
 </div>;
}
