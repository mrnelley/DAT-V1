import {useState} from 'react';
import {Field,Panel,Notice} from './ui.jsx';
export default function SubmissionScoreboard({data}) {
 const heads=data.headDepartments || [],[department,setDepartment]=useState('');
 const scored=data.people.filter(p=>p.points!=null),team=scored.filter(p=>heads.includes(p.department) && (!department || p.department===department));
 const table=people=><div className="review-table"><table><thead><tr><th>Person</th><th>Points this year</th><th>Current balance</th><th>This week</th><th>Scoring details</th></tr></thead><tbody>{people.map(p=>{
  const events=data.events.filter(e=>e.userId===p.id),record=data.records.find(r=>r.userId===p.id),current=events.find(e=>e.week===data.week);
  return <tr key={p.id}><th>{p.title}</th><td>{events.reduce((sum,e)=>sum+e.points,0)}</td><td>{p.points}</td><td>{record?.exempt?'Exempt':current?.outcome || (record?.firstAt?'Submitted':record?.expected?'Awaiting submission':'Not required')}</td><td><details><summary>View point changes</summary>{events.length?<ul>{events.map(e=><li key={e.week}>{e.week}: {e.points>0?'+':''}{e.points} · {e.outcome?.replaceAll('_',' ')}</li>)}</ul>:<p>No point changes this year.</p>}{record?.firstAt && <p>First submitted: {new Date(record.firstAt).toLocaleString()}</p>}{record?.submitted && !record.firstAt && <p>Admin-entered priorities · no submission credit.</p>}</details></td></tr>;
 })}</tbody></table>{!people.length && <Notice>No scored users for this selection.</Notice>}</div>;
 return <Panel><h3>{data.week.slice(0,4)} submission scoreboard</h3><p>Points this year are changes during the selected year. Current balance includes the starting 100 points and all recorded changes.</p>{heads.length>0 && <section aria-label="Department submission scores"><h4>My department scores</h4>{heads.length>1 && <Field label="Department scores" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">All my departments</option>{heads.map(d=><option key={d}>{d}</option>)}</Field>}{table(team)}</section>}<h4>{heads.length?'Other scores available to me':'Submission scores'}</h4>{table(heads.length?scored.filter(p=>!heads.includes(p.department)):scored)}</Panel>;
}
