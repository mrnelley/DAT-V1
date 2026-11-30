import { Alert, IconButton, Tooltip, Button, Checkbox, Chip, FormControlLabel, LinearProgress, Paper, TextField } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { focusContent } from './focus.js';

export function Action({ children, primary = false, ...props }) {
  return <Button type="button" variant={primary ? 'contained' : 'outlined'} disableElevation {...props}>{children}</Button>;
}
export function Field({ label, children, multiline, inputProps, type, error, helperText, onChange, onInvalid, ...props }) {
  const [invalid, setInvalid] = useState('');
  useEffect(() => { setInvalid(''); }, [props.value]);
  return <TextField label={label} fullWidth size="small" variant="outlined" type={type} multiline={multiline} minRows={multiline ? 3 : undefined} select={!!children} SelectProps={children ? { native: true } : undefined} InputLabelProps={{ shrink: true }} inputProps={inputProps} {...props} error={!!error || !!invalid} helperText={invalid || helperText} onInvalid={event => { setInvalid(event.target.validationMessage); onInvalid?.(event); }} onChange={event => { setInvalid(''); onChange?.(event); }}>{children}</TextField>;
}
export function Check({ label, checked, onChange, ...props }) {
  return <FormControlLabel label={label} control={<Checkbox size="small" checked={!!checked} onChange={event => onChange(event.target.checked)} {...props} />} />;
}
export function Panel({ children, className = '', ...props }) {
  return <Paper component="section" variant="outlined" className={`workspace-panel ${className}`} {...props}>{children}</Paper>;
}
export function Hero({ title, children, aside }) {
  return <div className="hero"><div><h2>{title}</h2>{children && <p>{children}</p>}</div>{aside}</div>;
}
export function Notice({ children, error = false }) {
  const ref = useRef(null);
  useEffect(() => { if (error && children) focusContent(ref.current); }, [error, children]);
  return children ? <Alert ref={ref} tabIndex={error ? -1 : undefined} severity={error ? 'error' : 'info'} role={error ? 'alert' : 'status'} aria-atomic="true">{children}</Alert> : null;
}
export function ResourceState({ resource, children }) {
  if (!resource.data) return resource.loading ? <div role="status"><LinearProgress /><p>Loading Compass…</p></div> : <><Notice error>{resource.error}</Notice><Action onClick={resource.reload}>Try again</Action></>;
  return <>{resource.loading && <LinearProgress />}<Notice error>{resource.error}</Notice>{resource.error && <Action onClick={resource.reload}>Try again</Action>}{children(resource.data)}</>;
}
export const statusLabels = { good: 'On track', watch: 'Watch', risk: 'Off track', pending: 'Details needed', not_started: 'Not started' };
export function Status({ value, label }) {
  return <Chip className={`badge ${value}`} size="small" label={label || statusLabels[value] || 'Details needed'} color={{ good: 'success', watch: 'warning', risk: 'error' }[value] || 'default'} variant="outlined" />;
}
export function Choices({ items, value, onChange, label, attribute = 'view' }) {
  return <nav className="workspace-choices" aria-label={label}>{items.map(([key, title]) => <Action key={key} primary={key === value} aria-pressed={key === value} {...{ [`data-${attribute}`]: key }} onClick={() => onChange(key)}>{title}</Action>)}</nav>;
}
export function DataTable({ rows }) {
  const keys = [...new Set(rows.flatMap(Object.keys))];
  return rows.length ? <div className="admin-table-wrap"><table><thead><tr>{keys.map(key => <th key={key}>{key.replaceAll('_', ' ')}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={row.id || index}>{keys.map(key => <td key={key}>{typeof row[key] === 'object' && row[key] !== null ? <details><summary>View record</summary><pre>{JSON.stringify(row[key], null, 2)}</pre></details> : String(row[key] ?? '')}</td>)}</tr>)}</tbody></table></div> : <p>No records match this view.</p>;
}

export function Help({ label, children }) {
  const [open, setOpen] = useState(false);
  return <Tooltip title={children} arrow followCursor enterDelay={200} disableInteractive open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} describeChild><IconButton size="small" aria-label={`Help: ${label}`} onClick={() => setOpen(v => !v)} onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>ⓘ</IconButton></Tooltip>;
}
