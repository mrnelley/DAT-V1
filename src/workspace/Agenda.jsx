import {useEffect,useState} from 'react';
import ContentCopyOutlinedIcon from '@mui/icons-material/esm/ContentCopyOutlined.js';
import EditOutlinedIcon from '@mui/icons-material/esm/EditOutlined.js';
import {Dialog,DialogTitle,DialogContent,IconButton} from '@mui/material';
import Quarterly from './Quarterly.jsx';
import {Action,Field,Notice,Panel,ResourceState} from './ui.jsx';
import {addDays,useOperation,useResource,useUnsaved,useWorkspace} from './hooks.js';
import {actionStatuses,agendaDate,currentAgendaWeek,mondayFor,teamAgreements} from './agenda.js';

const shortDate = new Intl.DateTimeFormat('en-US',{month:'short',day:'2-digit',timeZone:'UTC'});
const dueDate = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
function ActionDate({value,due=false}) {
 const date=new Date(value+'T12:00:00Z');
 if(!value || Number.isNaN(date.getTime()))return <span>{due?'No due date':'—'}</span>;
 return <time dateTime={value} title={agendaDate(value)}>{due?dueDate.format(date):shortDate.format(date).toUpperCase()}</time>;
}

const ownerLabel=(data,a)=>data.positions.find(p=>p.id===a.owner)?.title || a.owner || 'Unassigned';
const statusLabel=a=>actionStatuses.find(([s])=>s===a.status)?.[1] || a.status;
function actionSummary(data,week) {
 const heading='Action items for the week of '+agendaDate(week);
 const headers=['Action item','Owner','Due','Status and update'];
 const rows=data.actions.map(a=>[
  [a.title,a.priorityTitle && 'Priority: '+a.priorityTitle].filter(Boolean).join('\n'),
  ownerLabel(data,a),a.due ? dueDate.format(new Date(a.due+'T12:00:00Z')) : 'No due date',
  [statusLabel(a),a.note].filter(Boolean).join('\n')
 ]);
 const plain=[heading,...rows.map(([title,owner,due,status],i)=>`${i+1}. ${title}\nOwner: ${owner} | Due: ${due}\nStatus: ${status}`)].join('\n\n');
 const table=document.createElement('table');
 table.style.cssText='border-collapse:collapse;font:14px/1.4 Arial,sans-serif;width:100%';
 for(const [index,row] of [headers,...rows].entries()){
  const tr=table.insertRow();
  for(const value of row){
   const cell=document.createElement(index?'td':'th');
   cell.style.cssText='padding:8px;border:1px solid #cbd5df;vertical-align:top;text-align:left;'+(index?'':'background:#edf4fa');
   String(value).split('\n').forEach((line,i)=>{if(i)cell.append(document.createElement('br'));cell.append(line);});
   tr.append(cell);
  }
 }
 return {plain,html:`<p><strong>${heading}</strong></p>${table.outerHTML}`};
}
function CopyActions({data,week}){
 const [message,setMessage]=useState(''),[manual,setManual]=useState('');
 useEffect(()=>{if(message){const timer=setTimeout(()=>setMessage(''),5000);return()=>clearTimeout(timer);}},[message]);
 const copy=async()=>{
  setMessage('');
  const {plain,html}=actionSummary(data,week);
  const clipboard=window.navigator.clipboard;
  try{
   if(!clipboard?.write || !window.ClipboardItem)throw new Error('Plain text only');
   await clipboard.write([new window.ClipboardItem({'text/plain':new Blob([plain],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})})]);
  }catch{
   try{await clipboard.writeText(plain);}catch{setManual(plain);return;}
  }
  setMessage(`Copied ${data.actions.length} action item${data.actions.length===1?'':'s'}`);
 };
 return <><Action disabled={!data.actions.length} onClick={copy} startIcon={<ContentCopyOutlinedIcon/>}>Copy action items</Action>
  {message && <span role="status">{message}</span>}
  {manual && <Dialog open onClose={()=>setManual('')} fullWidth><DialogTitle>Copy action items</DialogTitle><DialogContent>
   <p>Clipboard access is unavailable. Select and copy the text below.</p>
   <textarea readOnly autoFocus onFocus={e=>e.target.select()} aria-label="Action items for email" rows={12} style={{width:'100%'}} value={manual}/>
   <Action onClick={()=>setManual('')}>Close</Action>
  </DialogContent></Dialog>}</>;
}

export default function Agenda() {
 const {store,canNavigate=()=>true,weeklyPanelActive=true}=useWorkspace();
 const [week,setWeek]=useState(currentAgendaWeek),[editing,setEditing]=useState(null),[action,setAction]=useState(null);
 const resource=useResource(()=>store.agenda(week),[store,week]);
 useEffect(()=>{if(!weeklyPanelActive)return;const timer=setInterval(()=>{if(document.visibilityState!=='hidden')resource.reload();},15000);return()=>clearInterval(timer);},[resource.reload,weeklyPanelActive]);
 const choose=value=>{if(value && canNavigate()){setEditing(null);setAction(null);setWeek(mondayFor(value));}};
 const refresh=async()=>{if(!await resource.reload())throw Error('Saved. Refresh the agenda to load the latest changes.');};
 return <section className="meeting-agenda" aria-label="Weekly meeting agenda">
  <div className="agenda-week-controls"><Field label="Agenda week beginning" type="date" value={week} onChange={e=>choose(e.target.value)}/><Action onClick={()=>choose(addDays(week,-7))}>Previous agenda</Action><Action onClick={()=>choose(currentAgendaWeek())}>Current week</Action><Action onClick={()=>choose(addDays(week,7))}>Next agenda</Action></div>
  <ResourceState resource={resource}>{data=>{
   const canEdit=data.canEdit && store.workspaceSession?.()?.allowWrites!==false, canAct=canEdit && data.isCurrentWeek;
   const content=data.content || {}, open=section=>setEditing({section,content:structuredClone(content),revision:data.revision});
   const notes=(key,title)=><AgendaNotes key={week+key} section={key} title={title} week={week} value={content[key] || ''} canEdit={canEdit} reload={refresh}/>;
   return <><p className="agenda-week-notice"><strong>{data.isCurrentWeek?'Current week':'Viewing another week'} · {agendaDate(week)}</strong><br/>The agenda opens to the current week. Weekly priorities open to next week for planning. Admin can add or edit agenda action items only for the current week.</p>
    <div className="agenda-layout"><aside className="agenda-agreements"><h2>Team Agreements – The Non-Negotiables</h2><ul>{teamAgreements.map(text=><li key={text}><strong>{text}</strong></li>)}</ul></aside>
    <div className="agenda-main"><header className="agenda-title"><h2>OPERATIONAL LEADERSHIP TEAM MEETING</h2><h3>Agenda for {agendaDate(week)}</h3><p><strong>Rotating Facilitation (<em>ABC order</em>) – {data.facilitator}</strong></p>{canEdit && <Action onClick={()=>open('facilitator')}>Edit facilitator</Action>}<p><strong><em>Next week: {data.nextFacilitator}</em></strong></p></header>
     <Panel className="agenda-section"><h3>Team Building – {data.facilitator}</h3></Panel>
     {notes('gratitude','Big wins & Gratitude')}
     <section className="agenda-section agenda-pulse"><h3>Enterprise Priority Pulse</h3><Quarterly key={week} agenda week={week}/></section>
     {notes('issues','Broken, At-Risk or Bottleneck Issues')}
     {notes('equity','Collaborative Engagement Using Equity Lens: Information Exchange, Problem Resolution, or Policy Discussion (as needed)')}
     <AgendaTable title="What's Happening This Week & Beyond" columns={[['date','Date'],['who',"Who's Involved"],['detail',"Detail of What's Happening"]]} rows={content.events || []} edit={canEdit?()=>open('events'):null}/>
     <AgendaTable title="PTO" columns={[['who','Who'],['when','When']]} rows={content.pto || []} edit={canEdit?()=>open('pto'):null}/>
     <Panel className="agenda-section"><div className="agenda-section-heading"><h3>Review of Action Items: What, Who, When</h3><div className="agenda-action-tools"><CopyActions key={week} data={data} week={week}/>{canAct && <Action onClick={()=>setAction({kind:'meeting',id:crypto.randomUUID(),week,revision:0,title:'',owner:'',due:addDays(week,4),status:'open',note:''})}>Add action item</Action>}</div></div><p>Submitted weekly-priority action items and meeting action items for the week of {agendaDate(week)}.</p>{!data.isCurrentWeek && <p>Action items are read-only outside the current week.</p>}
      <div className="agenda-table-wrap agenda-actions"><table aria-label="Review of action items">
       <thead><tr>{['Date','What','Who','Due / Status'].map(h=><th key={h} scope="col">{h}</th>)}{canAct && <th scope="col" className="agenda-edit-cell">Edit</th>}</tr></thead>
       <tbody>{data.actions.map(a=>{
        const edit=canAct ? ()=>setAction(a) : undefined;
        return <tr key={[a.kind,a.userId,a.priorityId,a.taskId,a.id].join('/')} className={canAct?'agenda-action-editable':undefined}
         onClick={canAct?e=>{if(!e.target.closest('button, a') && !window.getSelection()?.toString())edit();}:undefined}>
         <td><ActionDate value={a.date || week}/></td>
         <td><strong>{a.title}</strong>{a.priorityTitle && <small className="agenda-source">{a.priorityTitle}</small>}</td>
         <td data-label="Who">{ownerLabel(data,a)}</td>
         <td data-label="Due"><ActionDate value={a.due} due/><span className="agenda-action-status">{statusLabel(a)}</span>
          {a.note && <p className="preserve-lines">{a.note}</p>}</td>
         {canAct && <td className="agenda-edit-cell"><IconButton aria-label={`Edit action item: ${a.title}`} title="Edit action item" onClick={edit}><EditOutlinedIcon fontSize="small"/></IconButton></td>}
        </tr>;
       })}</tbody>
      </table></div>{!data.actions.length && <p>No action items for this week.</p>}
     </Panel>
     <section className="agenda-closing"><h3>Closing</h3>{notes('messages','Cascading messages to the organization')}{notes('forecast','Collaborative Engagement Topic Forecast')}<RatingPoll key={week} week={week} poll={data.poll} canVote={data.canVote && store.workspaceSession?.()?.allowWrites!==false} reload={refresh}/></section>
    </div></div>
    {editing && <AgendaEditor edit={editing} week={week} defaultFacilitator={data.defaultFacilitator} save={async payload=>{await store.saveAgenda(payload);await refresh();}} close={()=>setEditing(null)}/>}
    {action && <AgendaActionEditor action={action} positions={data.positions} save={async payload=>{await store.saveAgendaAction(payload);window.dispatchEvent(new Event('compass-action-updated'));await refresh();}} close={()=>setAction(null)}/>}
   </>;
  }}</ResourceState>
 </section>;
}
function AgendaNotes({section,title,week,value,canEdit,reload}) {
 const {store}=useWorkspace(),[draft,setDraft]=useState(value),[baseline,setBaseline]=useState(value),[dirty,setDirty]=useState(false),op=useOperation();
 useUnsaved(dirty,op.busy);
 useEffect(()=>{if(!dirty){setDraft(value);setBaseline(value);}},[value,dirty]);
 const save=event=>{
  event.preventDefault();
  if(!canEdit || !dirty)return;
  op.run(async()=>{
   // Merge only this card into the latest agenda, retaining changes in other cards.
   const latest=await store.agenda(week),current=latest.content?.[section] || '';
   if(current!==draft){
    if(current!==baseline)throw Error('These notes changed in another session. Your text is still here. Copy it before discarding changes to review the latest notes.');
    await store.saveAgenda({week,expectedRevision:latest.revision,content:{...latest.content,[section]:draft}});
   }
   await reload();setDirty(false);
  },'Notes saved.',{focus:false});
 };
 return <Panel className="agenda-section agenda-notes" component="form" onSubmit={save} data-agenda-notes={section}><h3>{title}</h3><Field label="Notes" name={section} multiline value={draft} placeholder="Add notes…" inputProps={{maxLength:10000,'aria-label':title+' notes'}} InputProps={{readOnly:!canEdit}} disabled={op.busy} onChange={e=>{if(canEdit){setDraft(e.target.value);setDirty(true);}}}/>{canEdit && dirty && <div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Save notes</Action><Action disabled={op.busy} onClick={()=>{setDirty(false);op.setMessage('');}}>Discard changes</Action></div>}<Notice error={op.failed}>{op.message}</Notice></Panel>;
}
function AgendaTable({title,columns,rows,edit}) {
 return <Panel className="agenda-section"><div className="agenda-section-heading"><h3>{title}</h3>{edit && <Action onClick={edit}>Edit {title==='PTO'?'PTO':'events'}</Action>}</div><div className="agenda-table-wrap"><table><thead><tr>{columns.map(([key,label])=><th key={key} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.id}>{columns.map(([key])=><td key={key} className="preserve-lines">{row[key]}</td>)}</tr>)}</tbody></table></div>{!rows.length && <p>No entries yet.</p>}</Panel>;
}
const sectionTitles={facilitator:'Facilitator',gratitude:'Big wins & Gratitude',issues:'Broken, At-Risk or Bottleneck Issues',equity:'Collaborative Engagement Using Equity Lens',events:"What's Happening This Week & Beyond",pto:'PTO',messages:'Cascading messages to the organization',forecast:'Collaborative Engagement Topic Forecast'};
function AgendaEditor({edit,week,defaultFacilitator,save,close}) {
 const [content,setContent]=useState(edit.content),[dirty,setDirty]=useState(false),[saved,setSaved]=useState(false),op=useOperation(),leave=useUnsaved(dirty,op.busy),section=edit.section;
 const change=value=>{setContent(c=>({...c,[section]:value}));setDirty(true);};
 const columns=section==='events'?[['date','Date'],['who',"Who's Involved"],['detail',"Detail of What's Happening"]]:[['who','Who'],['when','When']];
 return <Dialog open onClose={()=>{if(leave())close();}} fullWidth maxWidth="md" PaperProps={{className:'react-workspace workspace-dialog'}}><DialogTitle>{sectionTitles[section]} · {agendaDate(week)}</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await save({week,expectedRevision:edit.revision,content});setDirty(false);setSaved(true);close();},'Agenda saved.',{focus:false});}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy || saved}>
 {['events','pto'].includes(section)?<>{(content[section] || []).map((row,i)=><Panel key={row.id} className="workspace-form">{columns.map(([key,label])=><Field key={key} label={label} required value={row[key] || ''} type={key==='date'?'date':'text'} multiline={key==='detail'} inputProps={{maxLength:2000}} onChange={e=>change(content[section].map((r,n)=>n===i?{...r,[key]:e.target.value}:r))}/>)}<Action onClick={()=>change(content[section].filter((_,n)=>n!==i))}>Remove row</Action></Panel>)}<Action disabled={(content[section] || []).length>=50} onClick={()=>change([...(content[section] || []),{id:crypto.randomUUID()}])}>Add row</Action></>:<Field label={section==='facilitator'?'Facilitator override':'Notes'} multiline={section!=='facilitator'} value={content[section] || ''} helperText={section==='facilitator'?`Leave blank to use the rotation: ${defaultFacilitator}. Changes apply to this week only.`:undefined} inputProps={{maxLength:section==='facilitator'?150:10000}} onChange={e=>change(e.target.value)}/>}
 <div className="workspace-actions"><Action primary type="submit">Save agenda</Action><Action onClick={()=>{if(leave())close();}}>Cancel</Action></div></fieldset><Notice error={op.failed}>{op.message}</Notice></form></DialogContent></Dialog>;
}
function AgendaActionEditor({action,positions,save,close}) {
 const [form,setForm]=useState(action),[dirty,setDirty]=useState(false),op=useOperation(),leave=useUnsaved(dirty,op.busy);
 const change=(key,value)=>{setForm(f=>({...f,[key]:value}));setDirty(true);};
 return <Dialog open onClose={()=>{if(leave())close();}} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}}><DialogTitle>Action item · Current week</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await save(form);setDirty(false);close();},'Action item saved.',{focus:false});}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy}><p>Week of {agendaDate(action.week)}{action.kind==='weekly'?' · Updates the original weekly-priority action item.':'.'}</p><Field label="What" required value={form.title} inputProps={{maxLength:250}} onChange={e=>change('title',e.target.value)}/><Field label="Who" required value={form.owner} onChange={e=>change('owner',e.target.value)}><option value="">Choose a responsible position</option>{positions.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</Field><Field label="When" type="date" required value={form.due} onChange={e=>change('due',e.target.value)}/><Field label="Status" value={form.status} onChange={e=>change('status',e.target.value)}>{actionStatuses.map(([key,label])=><option key={key} value={key}>{label}</option>)}</Field><Field label="Status update" multiline value={form.note} inputProps={{maxLength:2000}} onChange={e=>change('note',e.target.value)}/><div className="workspace-actions"><Action primary type="submit">Save action item</Action><Action onClick={()=>{if(leave())close();}}>Cancel</Action></div></fieldset><Notice error={op.failed}>{op.message}</Notice></form></DialogContent></Dialog>;
}
function RatingPoll({week,poll,canVote,reload}) {
 const {store}=useWorkspace(),[choice,setChoice]=useState(''),op=useOperation();
 const count=poll?.count || 0,average=count?Number(poll.average).toFixed(1):'—';
 return <Panel className="agenda-section agenda-poll"><h4>Rate the meeting 1-10</h4><div className="agenda-poll-summary" aria-live="polite"><strong>{average}<small> / 10</small></strong><span>{count} {count===1?'response':'responses'}{poll?.myRating?` · Your rating: ${poll.myRating}`:''}</span></div><div className="agenda-rating-bars" role="img" aria-label={count?`Meeting ratings: average ${average} out of 10 from ${count} responses. ${Array.from({length:10},(_,i)=>`${i+1}: ${poll.distribution?.[i+1] || 0}`).join(', ')}`:'No meeting ratings yet.'}>{Array.from({length:10},(_,i)=>{const n=poll?.distribution?.[i+1] || 0;return <div key={i}><span>{n}</span><div className="agenda-rating-track"><div style={{height:`${count?n/count*100:0}%`}}/></div><strong>{i+1}</strong></div>;})}</div><p>1 = Needs improvement · 10 = Excellent. Results refresh every 15 seconds. One rating per person; resubmitting replaces your rating.</p>{canVote?<form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await store.rateAgenda({week,rating:Number(choice)});await reload();setChoice('');},'Meeting rating submitted.',{focus:false});}}><Field label="Your meeting rating" required value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Choose 1–10</option>{Array.from({length:10},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</Field><Action primary type="submit" disabled={op.busy || !choice}>Submit rating</Action></form>:<p>Rating is available during the current meeting week.</p>}<Notice error={op.failed}>{op.message}</Notice></Panel>;
}
