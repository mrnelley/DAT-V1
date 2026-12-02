import { useCallback, useId, useRef } from 'react';
import { Dialog, DialogTitle, DialogContent, IconButton } from '@mui/material';
import { WorkspaceContext, useWorkspace } from './hooks.js';

export function CreateButton({ label, ...props }) {
 return <IconButton className="elt-add" aria-label={label} title={label} {...props}>+</IconButton>;
}
export default function AdminEditor({ title, close, children }) {
 const parent=useWorkspace(),guards=useRef(new Set()),id=useId();
 const registerGuard=useCallback(guard=>{guards.current.add(guard);const unregister=parent?.registerGuard?.(guard);return ()=>{guards.current.delete(guard);unregister?.();};},[parent?.registerGuard]);
 const canNavigate=useCallback(()=>[...guards.current].every(guard=>guard()),[]);
 const dismiss=()=>{if(canNavigate())close();};
 return <WorkspaceContext.Provider value={{...parent,registerGuard,canNavigate}}><Dialog open onClose={dismiss} fullWidth maxWidth="md" aria-labelledby={id} PaperProps={{className:'react-workspace workspace-dialog'}}><DialogTitle id={id} className="admin-dialog-title">{title}<IconButton aria-label="Close editor" onClick={dismiss}>×</IconButton></DialogTitle><DialogContent sx={{pt:"12px !important"}}>{children}</DialogContent></Dialog></WorkspaceContext.Provider>;
}
