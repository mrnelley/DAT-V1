import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { focusSavedForm, formDestination } from './focus.js';

export const WorkspaceContext = createContext(null);
export const useWorkspace = () => useContext(WorkspaceContext);

// Every request is scoped to the mounted component and its current parameters.
export function useResource(fetcher, dependencies = []) {
  const fetchRef = useRef(fetcher); fetchRef.current = fetcher;
  const sequence = useRef(0);
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const reload = useCallback(async () => {
    const request = ++sequence.current;
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const data = await fetchRef.current();
      if (request === sequence.current) setState({ data, loading: false, error: '' });
      return request === sequence.current ? data : null;
    } catch (error) {
      if (request === sequence.current) setState(s => ({ ...s, loading: false, error: error.message }));
      return null;
    }
  }, []);
  useEffect(() => {
    setState({ data: null, loading: true, error: '' });
    reload();
    return () => { sequence.current++; };
  }, [...dependencies, reload]);
  useEffect(() => {
    const resume = () => { if (document.visibilityState !== 'hidden') reload(); };
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    window.addEventListener('compass-action-updated', resume);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('focus', resume); window.removeEventListener('online', resume); window.removeEventListener('compass-action-updated', resume); document.removeEventListener('visibilitychange', resume); };
  }, [reload]);
  return { ...state, reload };
}

export function useOperation({ target } = {}) {
  const workspace = useWorkspace();
  const lock = useRef(false), mounted = useRef(true);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = async (work, success = 'Saved.', { focus = true, pending = 'Saving…' } = {}) => {
    if (lock.current) return false;
    const destination = formDestination(target);
    destination.form?.setAttribute('aria-busy', 'true');
    lock.current = true; setBusy(true); setFailed(false); setMessage(pending);
    try {
      await work();
      if (mounted.current) setMessage(success);
      workspace?.notify?.(success);
      if (focus) window.setTimeout(() => focusSavedForm(destination), 0);
      return true;
    } catch (error) {
      if (mounted.current) { setMessage(error.message || 'The change could not be saved. Your entries are still here. Please try again.'); setFailed(true); }
      else workspace?.notify?.(error.message, 'error');
      return false;
    } finally {
      lock.current = false;
      destination.form?.setAttribute('aria-busy', 'false');
      if (mounted.current) setBusy(false);
    }
  };
  const reject = message => { setMessage(message); setFailed(true); };
  return { busy, message, failed, run, setMessage, reject };
}

export function useUnsaved(dirty, busy = false) {
  const workspace = useWorkspace();
  const latest = useRef({ dirty, busy }); latest.current = { dirty, busy };
  const canLeave = useCallback(() => !latest.current.busy && (!latest.current.dirty || window.confirm('Discard unsaved changes?')), []);
  useEffect(() => workspace?.registerGuard(canLeave, () => latest.current), [workspace?.registerGuard, canLeave]);
  useEffect(() => {
    const beforeUnload = event => {
      if (latest.current.dirty || latest.current.busy) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);
  return canLeave;
}

export const monthNow = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).formatToParts(new Date()).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}`;
};
export const addDays = (day, count) => new Date(Date.parse(`${day}T12:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
export const instant = value => value ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' }).format(new Date(value)) : '—';
export const number = value => value == null ? 'Not reported' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
export const roleLabels = { admin: 'System Admin', executive: 'Executive', elt: 'ELT', olt: 'OLT', director: 'Department Director', staff: 'Department Staff', external: 'Board / External' };
export const navigation = [['strategic', '2030 Plan Scorecard'], ['annual', 'Annual Scorecard'], ['quarterly', 'Quarterly'], ['weekly', 'Weekly'], ['workplans', 'Workplans'], ['planning', 'KPI planning'], ['learn', 'Learn'], ['admin', 'Admin']];
export const visible = (access, key) => !!access && (['leadership','olt'].includes(key) ? !!access.admin || (access.roles || []).includes(key==='leadership'?'elt':'olt') : key === 'planning' ? !!access.kpiPlanning : key === 'admin' ? !!access.admin : key === 'profile' ? access.features?.myDashboard === true : access.features?.[key] !== false && (key !== 'weekly' || access.weekly) && (key !== 'metrics' || access.metrics) && (!['strategic', 'annual', 'quarterly', 'workplans'].includes(key) || (access.scorecards ?? access.metrics)));

