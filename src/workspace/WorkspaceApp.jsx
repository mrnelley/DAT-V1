import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Avatar, Button, LinearProgress, Snackbar, ThemeProvider } from '@mui/material';
import { focusContent } from './focus.js';
import theme from '../theme/index.js';
import { brandAssets } from '../theme/brandAssets.js';
import { describeAuthCallback } from '../features/metric-entry/authSession.js';
import { WorkspaceContext, navigation, visible, useOperation } from './hooks.js';
import { Action, Field, Notice } from './ui.jsx';
import SignIn from './SignIn.jsx';
import NeedsAttention from './NeedsAttention.jsx';
const Scorecards = lazy(() => import('./KpiScorecards.jsx'));
const Quarterly = lazy(() => import('./Quarterly.jsx'));
const Workplans = lazy(() => import('./Workplans.jsx'));
const Weekly = lazy(() => import('./Weekly.jsx'));
const Learn = lazy(() => import('./Learn.jsx'));
const Profile = lazy(() => import('./Profile.jsx'));
const KpiPlanning = lazy(() => import('./KpiPlanning.jsx'));
const Admin = lazy(() => import('./Admin.jsx'));
const readView = () => {
  if (describeAuthCallback(window.location).active) return 'strategic';
  const requested = window.location.hash.slice(1).split('?')[0];
  const hash = ['metrics', 'record-progress'].includes(requested) ? 'annual' : ['olt','leadership'].includes(requested) ? 'quarterly' : requested;
  return [...navigation.map(([key]) => key), 'profile'].includes(hash) ? hash : 'strategic';
};
export function ProfileAvatar({ photo, name }) {
  const safe = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(photo || '');
  return <Avatar src={safe ? photo : undefined} alt="">{(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase()}</Avatar>;
}
class ScreenBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() { return this.state.error ? <><Notice error>{this.state.error.message}</Notice><Action onClick={() => this.setState({ error: null })}>Try again</Action></> : this.props.children; }
}

export default function WorkspaceApp({ store }) {
  const [view, setView] = useState(readView), [epoch, setEpoch] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const notify = useCallback((message, severity = 'success') => setFeedback({ message, severity, id: Date.now() }), []);
  const [auth, setAuth] = useState({ session: null, access: null, loading: true, error: '' });
  const request = useRef(0), user = useRef(null), guards = useRef(new Set()), currentView = useRef(view);
  currentView.current = view;
  const operation = useOperation();
  const registerGuard = useCallback(guard => { guards.current.add(guard); return () => guards.current.delete(guard); }, []);
  const canNavigate = useCallback(() => [...guards.current].every(guard => guard()), []);
  const setRoute = useCallback((next, replace = false) => {
    if (['olt','leadership'].includes(next)) next = 'quarterly';
    window.history[replace ? 'replaceState' : 'pushState'](null, '', '/#' + next); setView(next.split('?')[0]);window.dispatchEvent(new Event('compass-route-changed'));
  }, []);
  const navigate = useCallback(next => { if (next === currentView.current) return true; if (!canNavigate()) return false; setRoute(next); return true; }, [canNavigate, setRoute]);
  const refreshIdentity = useCallback(async (reset = false) => {
    const id = ++request.current;
    if (reset) { setAuth(s => ({ ...s, access: null, loading: true, error: '' })); setEpoch(n => n + 1); }
    let session = null;
    try {
      session = await store.session();
      if (id !== request.current) return;
      user.current = session?.user?.id || (session ? 'authenticated' : null);
      if (!session) { setAuth({ session: null, access: null, loading: false, error: '' }); return; }
      let access;
      try { access = await store.access(); } catch { await store.context(); access = await store.access(); }
      if (id !== request.current) return;
      setAuth({ session, access, loading: false, error: '' });
      const selected = currentView.current;
      if (selected !== 'profile' && !visible(access, selected)) {
        const first = navigation.find(([key]) => visible(access, key));
        if (first) setRoute(first[0], true);
      }
    } catch (error) {
      if (id === request.current) setAuth({ session, access: null, loading: false, error: error.message });
    }
  }, [store, setRoute]);
  useEffect(() => {
    refreshIdentity(true);
    const off = store.onAuthChange?.((event, session) => {
      const next = session?.user?.id || (session ? 'authenticated' : null);
      if (event === 'SIGNED_OUT' || (event !== 'INITIAL_SESSION' && next !== user.current)) refreshIdentity(true);
    });
    const position = () => refreshIdentity(true);
    const workspace = () => { setRoute(store.workspaceSession?.() ? 'strategic' : 'admin', true); refreshIdentity(true); };
    const changed = () => refreshIdentity();
    window.addEventListener('compass-position-changed', position);
    window.addEventListener('compass-workspace-changed', workspace);
    window.addEventListener('compass-profile-updated', changed);
    window.addEventListener('compass-auth-required', position);
    const routeChanged = () => {
      const next = readView();
      if (next === currentView.current) return;
      if (canNavigate()) setView(next.split('?')[0]); else window.history.replaceState(null, '', '/#' + currentView.current);
    };
    window.addEventListener('popstate', routeChanged); window.addEventListener('hashchange', routeChanged);
    return () => {
      request.current++; off?.();
      window.removeEventListener('compass-position-changed', position); window.removeEventListener('compass-workspace-changed', workspace);
      window.removeEventListener('compass-profile-updated', changed); window.removeEventListener('compass-auth-required', position);
      window.removeEventListener('popstate', routeChanged); window.removeEventListener('hashchange', routeChanged);
    };
  }, [store, refreshIdentity, setRoute, canNavigate]);
  const { access, session } = auth;
  useEffect(() => {
    if (!access) return;
    document.title = `${navigation.find(([key]) => key === view)?.[1] || 'My workspace'} | Compass`;
    focusContent('#workspace-title');
  }, [view, epoch, !!access]);
  const selected = store.workspaceSession?.();
  const name = selected?.name || selected?.email || access?.profile?.displayName || session?.user?.user_metadata?.full_name || session?.user?.email || access?.positionTitle || 'Your workspace';
  const signedOut = !auth.loading && !auth.error && !session;
  useEffect(() => {
    document.body.classList.toggle('signin-mode', signedOut);
    document.body.classList.toggle('weekly-mode', !!access && view === 'weekly');
    return () => { document.body.classList.remove('signin-mode', 'weekly-mode'); };
  }, [signedOut, access, view]);
  const signOut = () => { if (canNavigate()) operation.run(async () => { await store.signOut(); setRoute('strategic', true); await refreshIdentity(true); }, 'Signed out.'); };
  let screen;
  if (visible(access, view) && !(view === 'profile' && selected)) {
    screen = view === 'planning' ? <KpiPlanning/> : view === 'quarterly' ? <Quarterly/> : view === 'workplans' ? <Workplans/> : view === 'weekly' ? <Weekly /> : view === 'learn' ? <Learn /> : view === 'profile' ? <Profile /> : view === 'admin' ? <Admin /> : <Scorecards kind={view} />;
  } else screen = <Notice>{view === 'profile' ? 'Your working dashboard has not been enabled yet.' : 'No workspace sections are assigned. Contact your Compass administrator.'}</Notice>;
  return <ThemeProvider theme={theme}><WorkspaceContext.Provider value={{ store, access, navigate, registerGuard, canNavigate, refreshIdentity, notify }}>
    <div className="react-workspace">
      <a className="workspace-skip" href="#surface" onClick={event => { event.preventDefault(); focusContent('#surface'); }}>Skip to workspace</a>
      <header className="topbar"><div className="brand"><img className="brand-logo" src={brandAssets.compassPrimary} alt="" width="44" height="44" /><div><strong>Compass</strong><small>HDC MIDATLANTIC</small></div></div>
        <div className="account"><Button className="profile-link" data-surface="profile" aria-label="Open my profile and working dashboard" disabled={!visible(access, 'profile') || !!selected} onClick={() => navigate('profile')}><div><strong>{name}</strong><small>{access ? access.positionTitle : 'Sign in to Compass'}</small></div><ProfileAvatar name={name} photo={selected ? null : access?.profile?.photo} /></Button>
          {access?.positions?.length > 1 && <Field label="Working position" value={access.positionId || ''} onChange={e => { if (canNavigate()) store.selectPosition(e.target.value); }}>{access.positions.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</Field>}
          <div className="account-actions">{visible(access, 'admin') && <Action data-surface="admin" onClick={() => navigate('admin')}>Admin</Action>}{access && store.attention && <NeedsAttention key={epoch}/>}
          {session && <Action className="sign-out" disabled={operation.busy} onClick={signOut}>Sign out</Action>}</div>
        </div>
      </header>
      <main>
        {selected && <aside className="workspace-banner"><div><strong>Viewing as {selected.name || selected.email}</strong><p>{selected.positionTitle} · {selected.allowWrites ? 'Saving enabled — changes affect real records and are attributed to you.' : 'View only — saving is disabled.'}</p></div><Action disabled={operation.busy} onClick={() => { if (canNavigate()) operation.run(() => store.endWorkspace(), 'Returned to Admin.'); }}>Return to my Admin workspace</Action></aside>}
        <Notice error={operation.failed}>{operation.message}</Notice>
        {!signedOut && <h1 className="sr-only" id="workspace-title" tabIndex={-1}>{({ planning: 'KPI planning', weekly: 'Weekly accountability', admin: 'Admin', learn: 'Learn', profile: 'My workspace', quarterly: 'Quarterly dashboard', workplans: 'Workplans' })[view] || (view === 'annual' ? 'Annual Scorecard' : '2030 Plan Scorecard')}</h1>}
        {access && <nav className="workspace-choices main-navigation" aria-label="Compass">{navigation.filter(([key]) => key !== 'admin' && visible(access, key)).map(([key, label]) => <Action key={key} data-surface={key} primary={view === key} aria-current={view === key ? 'page' : undefined} aria-pressed={view === key} onClick={() => navigate(key)}>{label}</Action>)}</nav>}
        <section id="surface" aria-label="Workspace" tabIndex={-1}>
          {auth.loading ? <div role="status"><LinearProgress /><p>Loading Compass…</p></div> : auth.error ? <><h2>{session ? 'Your Microsoft sign-in is complete' : 'Compass could not connect'}</h2><Notice error>{auth.error}</Notice><Action onClick={() => refreshIdentity(true)}>Try again</Action></> : signedOut ? <SignIn store={store} /> : <ScreenBoundary key={`${epoch}:${view}`}><Suspense fallback={<div role="status"><LinearProgress />Loading workspace…</div>}>{screen}</Suspense></ScreenBoundary>}
        </section>
        <footer className="footer"><span>Compass / HDC MidAtlantic</span></footer>
      </main>
      <Snackbar key={feedback?.id} open={!!feedback} autoHideDuration={feedback?.severity === 'error' ? null : 8000} anchorOrigin={{ vertical: 'top', horizontal: 'center' }} onClose={(_, reason) => { if (reason !== 'clickaway') setFeedback(null); }}>
        <Alert variant="filled" severity={feedback?.severity || 'success'} role={feedback?.severity === 'error' ? 'alert' : 'status'} onClose={() => setFeedback(null)}>{feedback?.message}</Alert>
      </Snackbar>
    </div>
  </WorkspaceContext.Provider></ThemeProvider>;
}
