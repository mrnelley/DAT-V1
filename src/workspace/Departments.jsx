import { useState } from 'react';
import AdminEditor, { CreateButton } from './AdminEditor.jsx';
import { useOperation, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Field, Notice, Panel } from './ui.jsx';
export function DepartmentCreator({ onCreated }) {
 const [open,setOpen]=useState(false);
 return <><CreateButton label="Create department" onClick={()=>setOpen(true)}/>{open && <AdminEditor title="New department" close={()=>setOpen(false)}><DepartmentForm saved={async name=>{await onCreated(name);setOpen(false);}}/></AdminEditor>}</>;
}
function DepartmentForm({ saved }) {
 const {store}=useWorkspace(),op=useOperation(),[name,setName]=useState('');
 useUnsaved(!!name,op.busy);
 return <form className="workspace-form" onSubmit={e=>{e.preventDefault();e.stopPropagation();op.run(async()=>{const result=await store.saveDepartment({name});await saved(result.name);},'Department created.',{focus:false});}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy}><Field label="Department name" required inputProps={{maxLength:150}} value={name} onChange={e=>setName(e.target.value)}/><Action primary type="submit">Create department</Action></fieldset><Notice error={op.failed}>{op.message}</Notice></form>;
}
export default function Departments({ departments, refresh }) {
 return <Panel><header className="elt-workspaces-heading"><h3>Departments</h3><DepartmentCreator onCreated={refresh}/></header><p>Associate positions with these departments and assign department-head responsibility in the position editor.</p><ul>{departments.map(name=><li key={name}>{name}</li>)}</ul></Panel>;
}
