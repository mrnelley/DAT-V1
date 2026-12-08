import {useEffect} from 'react';
import {useWorkspace} from './hooks.js';
import {Action,Status} from './ui.jsx';
import {latestSignal,scopeKey} from '../features/scorecards/kpiSignals.js';
export function revealEvidence(element) {
 if(!element)return false;
 for(let parent=element.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
 element.scrollIntoView?.({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
 element.setAttribute('tabindex','-1');element.focus({preventScroll:true});element.classList.remove('evidence-highlight');void element.offsetWidth;element.classList.add('evidence-highlight');return true;
}
export default function KpiOwnership({metric,date}) {
 const {navigate,canNavigate=()=>true}=useWorkspace();
 useEffect(()=>{const params=new URLSearchParams(window.location.hash.split('?')[1]),user=params.get('reporter');if(!user)return;const scope=metric.reporters?.find(s=>s.userId===user && s.kind==='action');if(!scope)return;const row=[...document.querySelectorAll('[data-work-user]')].find(el=>el.dataset.workUser===scope.weeklyUserId && el.dataset.workWeek===scope.week && el.dataset.workPriority===scope.priorityId);if(row)revealEvidence([...row.querySelectorAll('[data-action-id]')].find(el=>el.dataset.actionId===scope.actionId) || row);},[metric.id,metric.reporters]);
 const reveal=(scope,event)=>{if(!canNavigate())return;const root=event.currentTarget.closest('.kpi-detail');if(!root){navigate('annual?kpi='+encodeURIComponent(metric.id)+'&reporter='+encodeURIComponent(scope.userId));return;}const rows=[...root.querySelectorAll('[data-work-user]')];const row=rows.find(el=>el.dataset.workUser===scope.weeklyUserId && el.dataset.workWeek===scope.week && el.dataset.workPriority===scope.priorityId);if(row)revealEvidence([...row.querySelectorAll('[data-action-id]')].find(el=>el.dataset.actionId===scope.actionId) || row);else navigate('annual?kpi='+encodeURIComponent(metric.id)+'&reporter='+encodeURIComponent(scope.userId));};
 return <section className="kpi-ownership"><p><strong>Department:</strong> {(metric.ownerDepartments || []).join(', ') || 'Not assigned'}</p><p><strong>Signal owner:</strong> {metric.signalOwners?.length?metric.signalOwners.map(o=>o.name+' ('+o.department+')').join(', '):'Department head not assigned'}</p>{!!metric.reporters?.length && <><h4>Additional reporters</h4><ul>{metric.reporters.map(s=>{const signal=latestSignal(metric,date,{official:true,userId:s.userId,scope:s});return <li key={s.userId+scopeKey(s)}>{s.name} — {s.kind==='workplan'?<Action onClick={()=>navigate('workplans?year='+s.year+'&workplan='+encodeURIComponent(s.workplanId))}>{s.title}</Action>:<Action onClick={event=>reveal(s,event)}>{s.title} · {s.week}</Action>}{signal && <p><Status value={signal.status}/> {signal.observedOn} · {signal.note}</p>}</li>;})}</ul></>}</section>;
}
