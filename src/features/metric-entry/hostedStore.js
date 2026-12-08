import { createClient } from '@supabase/supabase-js';
import { authFlowForHash, signInWithMicrosoft } from './authFlow.js';
import { createAuthSession, describeAuthCallback } from './authSession.js';
import { createWorkspaceSession } from '../admin/workspaceSession.js';
import { invokeEdgeFunction } from '../../lib/edgeFunctions.js';
const callback = describeAuthCallback(location);
const client = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY, {
  auth: { flowType: authFlowForHash(location.hash), storageKey: 'compass-hosted-auth' },
});
const authSession = createAuthSession(client.auth, callback, () => history.replaceState(null, '', '/#strategic'));
let selectedPosition=null;
async function directRpc(name, args) {
  const request=client.rpc(name,args);
  if(selectedPosition)request.setHeader('x-compass-position',selectedPosition);
  const { data, error } = await request;
  if (error) {if(error.message.startsWith('This position is no longer assigned'))selectedPosition=null;throw new Error(error.message);}
  return data;
}
const workspace = createWorkspaceSession(directRpc, () => window.dispatchEvent(new Event('compass-workspace-changed')));
const rpc = (name, args) => workspace.call(name, args);
export const metricStore = {
  session: () => authSession.session(),
  workspaceSession: () => workspace.current(),
  startWorkspace: (userId, allowWrites) => {selectedPosition=null;return workspace.start(userId, allowWrites);},
  endWorkspace: () => {selectedPosition=null;return workspace.end();},
  selectPosition(positionId) {selectedPosition=positionId||null;window.dispatchEvent(new Event('compass-position-changed'));},
  positions: () => rpc('compass_admin_positions'),
  saveDepartment: payload => rpc('compass_admin_save_department',{payload}),
  createWorkplan: payload => rpc('compass_create_workplan',{payload}),
  savePosition: payload => rpc('compass_admin_save_position',{payload}),
  setMetricPositions: payload => rpc('compass_admin_set_metric_positions',{payload}),
  signInProblem: () => authSession.problem(),
  onAuthChange(listener) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {workspace.clear();selectedPosition=null;}
      // Leave Supabase's callback before making further authenticated requests.
      setTimeout(() => listener(event, session), 0);
    });
    return () => data.subscription.unsubscribe();
  },
  async signInMicrosoft() {
    await signInWithMicrosoft(client.auth, location.origin);
    authSession.clearProblem();
  },
  async sendCode(email) {
    const {error} = await client.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: `${location.origin}/auth/callback` } });
    if(error) throw error;
    authSession.clearProblem();
  },
  async verifyCode(email, token) {
    const {error} = await client.auth.verifyOtp({ email: email.trim(), token: token.trim(), type: 'email' });
    if(error) throw error;
  },
  async signOut() { const {error} = await client.auth.signOut({scope:'local'}); if(error) throw error; },
  myWorkspace: () => rpc('compass_my_workspace'),
  saveProfile: payload => rpc('compass_save_profile',{payload}),
  context: () => rpc('compass_metric_context'),
  access: () => rpc('compass_access_context'),
  async scorecards(month) {
    const [data,targets,domainData]=await Promise.all([rpc('compass_scorecard_data',{report_month:`${month}-01`}),rpc('compass_scorecard_targets',{target_year:Number(month.slice(0,4))}),rpc('compass_domain_signals',{plan_year:Number(month.slice(0,4))})]);
    return {...data,targets,domainSignals:domainData.domains};
  },
  async scorecardRange(start,end) {const [data,domains]=await Promise.all([rpc('compass_scorecard_range',{start_date:start,end_date:end}),rpc('compass_domain_signals',{plan_year:Number(end.slice(0,4))})]);return {...data,domainSignals:domains.domains};},
  attention: () => rpc('compass_attention_context'),
  completeAlert: payload => rpc('compass_complete_alert',{payload}),
  saveActionProgress: payload => rpc('compass_save_action_progress',{payload}),
  baselineContext: metricId => rpc('compass_baseline_context',{metric_key:metricId}),
  saveKpiSignal: payload => rpc('compass_save_kpi_signal',{payload}),
  saveBaseline: payload => rpc('compass_save_baseline',{payload}),
  reportingControls: () => rpc('compass_admin_reporting_controls'),
  reminderActionChoices: payload => rpc('compass_admin_reminder_action_choices',{payload}),
  saveReportingControls: payload => rpc('compass_admin_save_reporting_controls',{payload}),
  eltWorkspace: date => rpc('compass_elt_workspace', {as_of:date}),
  saveEltWorkspace: payload => rpc('compass_save_elt_workspace', {payload}),
  oltWorkspace: date => rpc('compass_olt_workspace', {as_of:date}),
  saveOltWorkspace: payload => rpc('compass_save_olt_workspace', {payload}),
  quarterly: date => rpc('compass_quarterly', {as_of:date}),
  saveQuarterly: payload => rpc('compass_save_quarterly', {payload}),
  commitments: date => rpc('compass_commitments', {as_of:date}),
  saveCommitment: payload => rpc('compass_save_commitment', {payload}),
  workplans: year => rpc('compass_workplans', {plan_year:year}),
  saveWorkplan: payload => rpc('compass_save_workplan', {payload}),
  async kpiCatalog(year) {const [data,domains]=await Promise.all([rpc('compass_kpi_catalog',{plan_year:year}),rpc('compass_domain_signals',{plan_year:year})]);return {...data,domainSignals:domains.domains};},
  saveDomainSignal: payload => rpc('compass_save_domain_signal',{payload}),
  saveKpiDraft: payload => rpc('compass_admin_save_kpi_draft', {payload}),
  unlockKpi: payload => rpc('compass_admin_unlock_kpi', {payload}),
  publishKpi: payload => rpc('compass_admin_publish_kpi', {payload}),
  kpiEvidence: (metricId,year) => rpc('compass_admin_kpi_evidence', {metric_key:metricId,plan_year:year}),
  saveKpiRelationship: payload => rpc('compass_admin_save_kpi_relationship', {payload}),
  endKpiRelationship: payload => rpc('compass_admin_end_kpi_relationship', {payload}),
  saveAnnualObjective: payload => rpc('compass_admin_save_annual_objective', {payload}),
  propertyHierarchy: () => rpc('compass_admin_property_hierarchy'),
  saveRegion: payload => rpc('compass_admin_save_region', {payload}),
  assignProperty: payload => rpc('compass_admin_assign_property', {payload}),
  targets: year => rpc('compass_scorecard_targets',{target_year:year}),
  saveTarget: payload => rpc('compass_set_scorecard_target',{payload}),
  saveAnnualTarget: payload => rpc('compass_admin_save_annual_target',{payload}),
  members: () => rpc('compass_admin_members'),
  saveMember: payload => rpc('compass_set_metric_member', { payload }),
  adminWorkspace: () => rpc('compass_admin_workspace'),
  saveTeam: payload => rpc('compass_admin_save_team',{payload}),
  saveProperty: payload => rpc('compass_admin_save_property',{payload}),
  setFeature: (userId,key,value) => rpc('compass_admin_set_feature',{target_user:userId,feature:key,enabled_value:value}),
  adminRecords: (kind,page=0,search='') => rpc('compass_admin_records',{record_kind:kind,page_number:page,search_text:search}),
  adminArchive: (period,search='') => rpc('compass_admin_archive',{archive_period:period,search_text:search}),
  async manageUser(payload) {
    if(workspace.current())throw new Error('Return to your Admin account to manage users.');
    return invokeEdgeFunction(client,'compass-admin-users',{
      action:payload.action==='invite'?'Send Compass invitation':'Connect person to position',body:payload,
    });
  },
  list: department => rpc('compass_metric_entries', { target_department: department }),
  save: payload => rpc('compass_save_metric_entry', { payload }),
  agenda: week => rpc('compass_agenda',{week_date:week}),
  saveAgenda: payload => rpc('compass_save_agenda',{payload}),
  saveAgendaAction: payload => rpc('compass_save_agenda_action',{payload}),
  rateAgenda: payload => rpc('compass_rate_agenda',{payload}),
  weekly: week => rpc('compass_weekly_context', week ? { week_date: week } : {}),
  correctWeekly: payload => directRpc('compass_admin_correct_weekly', { payload, workspace_session: workspace.current()?.id || null }),
  saveWeekly: (payload, finalizing) => rpc('compass_save_weekly', { payload, finalizing }),
};

