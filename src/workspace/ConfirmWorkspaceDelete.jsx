import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, IconButton, SvgIcon } from '@mui/material';
import { Action, Check, Field, Notice } from './ui.jsx';
import { useOperation, useUnsaved } from './hooks.js';

export function TrashButton({label,...props}) {
  return <IconButton aria-label={label} title={label} {...props}><SvgIcon><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 10v7m4-7v7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></SvgIcon></IconButton>;
}
export default function ConfirmWorkspaceDelete({title,summary,metricOnly=false,onClose,onConfirm}) {
  const [confirmed,setConfirmed]=useState(false),op=useOperation();useUnsaved(false,op.busy);
  return <Dialog open fullWidth maxWidth="sm" onClose={()=>{if(!op.busy)onClose();}} PaperProps={{className:'react-workspace workspace-dialog'}} aria-labelledby="workspace-delete-title"><DialogTitle id="workspace-delete-title">{metricOnly?'Remove this KPI from the workspace?':'Delete this workspace?'}</DialogTitle><DialogContent>
    <h3>{title}</h3><p>Before continuing, save any notes or information you want to keep.</p><p>{metricOnly?'This removes the KPI from this workspace only.':'This removes the workspace card and its KPI list.'} KPI definitions, results, and scorecard history stay available.</p>
    <details><summary>Review or copy the card’s contents</summary><Field label="Card contents" multiline value={summary} InputProps={{readOnly:true}} onFocus={e=>e.target.select()}/></details>
    <Check label="I've saved anything I need, or don't need a copy." checked={confirmed} onChange={setConfirmed} disabled={op.busy}/><Notice error={op.failed}>{op.message}</Notice>
    <div className="workspace-actions"><Action disabled={op.busy} onClick={onClose}>Keep it</Action><Action primary color="error" disabled={!confirmed || op.busy} onClick={()=>op.run(async()=>{await onConfirm();onClose();},metricOnly?'KPI removed from workspace.':'Workspace deleted.',{focus:false})}>{op.busy?'Deleting…':metricOnly?'Remove from workspace':'Delete workspace'}</Action></div>
  </DialogContent></Dialog>;
}
