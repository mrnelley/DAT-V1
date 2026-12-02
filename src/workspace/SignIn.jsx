import { useState } from 'react';
import { brandAssets } from '../theme/brandAssets.js';
import { Action, Notice } from './ui.jsx';
export default function SignIn({ store }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(() => store.signInProblem?.() || '');
  const signIn = async () => { if (busy) return; setBusy(true); setMessage('Opening Microsoft sign-in…'); try { await store.signInMicrosoft(); } catch (error) { setMessage(error.message); setBusy(false); } };
  return <div className="signin-layout"><section className="signin-story" aria-label="Compass"><img className="signin-brand-logo" src={brandAssets.compassReverse} alt="Compass" width="280" height="280" /></section><section className="signin-entry" aria-labelledby="signin-title"><div className="signin-entry-inner"><h1 id="signin-title">Welcome to<br />Compass.</h1><Action primary id="microsoft-signin" disabled={busy} onClick={signIn} aria-describedby="signin-account-hint"><span className="microsoft-mark" aria-hidden="true"><i /><i /><i /><i /></span>Sign in with Microsoft</Action><p id="signin-account-hint" className="signin-account-hint">Use your HDC Microsoft account.</p><Notice>{message}</Notice></div></section></div>;
}
