import { focusContent } from './focus.js';
import { MetricForm } from './MetricEntry.jsx';
import AnnualTargetForm from './AnnualTargetForm.jsx';
import { metricForMonth, methodDescription } from '../features/scorecards/kpiMethods.js';
import { useState } from 'react';
import { calculateResult, formatKpi, progressSeries, progressStatus } from '../features/scorecards/kpiProgress.js';
import { useResource, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, Panel, ResourceState, Status } from './ui.jsx';

export function KpiChart({ metric, series }) {
  const points = series.filter(p => p.value != null), current = series.at(-1)?.value;

  const high = Math.max(...points.map(p => p.value), ...series.map(p=>Number(p.target?.value ?? metric.target?.value ?? 0)), 1), low = Math.min(0, ...points.map(p => p.value));
  const y = value => 135 - (value - low) / (high - low) * 110, x = index => 50 + index * 40;
  const width = Math.max(180, series.length * 40 + 60), target = metric.target?.value;
  const numberOnly = metric.visualization === 'number', progress = metric.visualization === 'progress';
  return <div className="kpi-chart">
    {!points.length && <p>{series.at(-1)?.state === 'not_started' ? 'Not tracking yet.' : 'No results recorded for this period.'}</p>}
    {!!points.length && !numberOnly && (progress && target != null && current != null && target > 0 && ['gt', 'gte'].includes(metric.target.operator)
      ? <><progress max={Number(target)} value={Math.max(0, Math.min(current, Number(target)))} aria-label={`${metric.name}: ${formatKpi(current, metric.unit)} of ${formatKpi(target, metric.unit)}`} /><p>{formatKpi(current, metric.unit)} of {formatKpi(target, metric.unit)}</p></>
      : <svg viewBox={`0 0 ${width} 165`} role="img" aria-label={`${metric.name}, monthly ${metric.aggregation === 'cumulative' ? 'cumulative totals' : 'results'}`}>
        <line x1="45" x2={width - 15} y1={y(0)} y2={y(0)} stroke="currentColor" opacity=".3" />
        {series.map((p,i)=>{const t=p.state==='not_started' ? null : p.methodId ? p.target?.value : target;return t==null?null:<line key={p.period+'target'} x1={x(i)-20} x2={x(i)+20} y1={y(t)} y2={y(t)} stroke="var(--kpi-target, #936328)" strokeDasharray="4 3"><title>Target for {p.period}: {formatKpi(t,p.unit||metric.unit)}</title></line>;})}
        <text x="3" y="17" fontSize="9">{formatKpi(high, metric.unit)}</text>
        {series.map((p, i) => <g key={p.period}><text x={x(i)} y="156" textAnchor="middle" fontSize="10">{p.period.slice(5)}</text>{p.value != null && (metric.visualization === 'bar'
          ? <rect x={x(i) - 10} y={Math.min(y(0), y(p.value))} width="20" height={Math.max(1, Math.abs(y(0) - y(p.value)))} fill="currentColor"><title>{p.period}: {formatKpi(p.value, metric.unit)}</title></rect>
          : <><circle cx={x(i)} cy={y(p.value)} r="4" fill="currentColor"><title>{p.period}: {formatKpi(p.value, metric.unit)}</title></circle>{i > 0 && series[i - 1].value != null && series[i - 1].methodId === p.methodId && <line x1={x(i - 1)} x2={x(i)} y1={y(series[i - 1].value)} y2={y(p.value)} stroke="currentColor" strokeWidth="2" />}</>)}</g>)}
      </svg>)}
    <details><summary>Monthly values</summary><table><thead><tr><th>Month</th><th>Result</th><th>Last updated</th><th>Rules</th><th>Target</th></tr></thead><tbody>{series.map(p => <tr key={p.period}><td>{p.period}</td><td>{p.state === "not_started" ? "Not tracking yet" : formatKpi(p.value, p.unit || metric.unit)}</td><td>{p.baseline ? "Opening assumption" : p.observedOn || "—"}{p.carried ? " · latest available" : ""}</td><td>{p.version ? "Version " + p.version : "—"}</td><td>{p.target?.value == null ? "—" : formatKpi(p.target.value,p.unit||metric.unit)}</td></tr>)}</tbody></table></details>
  </div>;
}
export function KpiCard({ metric, observations, month, leadershipPriorities, leadership = false, relationships = [], allMetrics = [], workContributions = [], actions }) {
  const series = progressSeries(metric, observations, month), value = series.at(-1)?.value;
  const entries = observations.filter(e => e.metricId === metric.id), elt = entries.filter(e => e.leadershipRoles?.some(r => ['elt', 'executive'].includes(r)));
  const directWork = workContributions.filter(p=>p.priority.kpiIds?.includes(metric.id) && (!leadership || p.roles?.some(r=>['elt','executive'].includes(r))));
  const work = (leadershipPriorities || []).filter(p => p.priority.kpiIds?.includes(metric.id));
  return <Panel className="kpi-card"><div className="kpi-card-heading"><h3>{metric.name}</h3><Status value={progressStatus(series.at(-1)?.baseline ? null : value, metric.target)} /></div>
    <p>{metric.scope === 'enterprise' ? 'Enterprise KPI' : 'Department KPI'} · Owners: {(metric.ownerDepartments || []).join(', ') || 'Not assigned'}</p>
    <strong className="kpi-current">{formatKpi(value, metric.unit)}</strong>
    {series.at(-1)?.baseline ? <p>Assumed opening balance · {metric.baseline?.date}. No reported update yet.</p> : series.at(-1)?.observedOn && <p>Last reported {series.at(-1).observedOn}{series.at(-1).carried ? ' · latest available update' : ''}</p>}
    {metric.baseline && value!=null && !series.at(-1)?.baseline && <p>{value<=metric.baseline.value ? 'Reduction' : 'Increase'} from {formatKpi(metric.baseline.value,metric.unit)} opening assumption: {formatKpi(Math.abs(metric.baseline.value-value),metric.unit)}.</p>}
    {metric.target && <p>Target: {{gte: 'At least', gt: 'Greater than', lte: 'At most', lt: 'Less than'}[metric.target.operator]} {formatKpi(metric.target.value, metric.unit)}</p>}
    {actions}
    <details><summary>Trend and monthly results</summary><KpiChart metric={metric} series={series} /></details>
    {leadership && <div className="leadership-contribution"><h4>ELT activity</h4><p>{elt.filter(e => e.kind === 'result').length} recorded results · {elt.filter(e => e.kind === 'support').length} supporting updates · {work.length} linked weekly priorities</p><p>The result above includes all departments.</p>{work.map((w, i) => <p key={i}><strong>{w.person}</strong> · {w.week}<br />{w.priority.title}</p>)}</div>}
    <details><summary>{leadership ? 'ELT evidence' : 'Results and supporting work'} ({(leadership ? elt : entries).length})</summary>{(leadership ? elt : entries).map(e => <article key={e.id}><p><strong>{e.kind === 'support' ? 'Supporting work' : formatKpi(e.value, metric.unit)}</strong> · {e.observedOn} · {e.department}</p><p>{e.description}</p><small>{e.contributor}</small></article>)}</details>
    {!!directWork.length && <details><summary>Weekly priorities and action plans ({directWork.length})</summary>{directWork.map((w,i)=><article key={i}><strong>{w.priority.title}</strong><p>{w.person} · Week of {w.week}</p><p>{w.priority.desiredResult}</p>{(w.priority.tasks||[]).map((task,j)=><p key={j}>Action: {task.title} · {task.status||'Planned'}</p>)}</article>)}</details>}
    {!!relationships.length && <ConnectedWork metric={metric} relationships={relationships} metrics={allMetrics} work={workContributions} observations={observations} month={month} leadership={leadership}/>}
    <details><summary>How this KPI is measured</summary>{metric.method && <p>Tracking since {metric.startsOn}. Rules version {metric.method.version}, effective {metric.method.effective_from}. {metric.sourceNote}</p>}<p>{metric.definition || 'Definition needs Admin planning.'}</p><p>{metric.method ? methodDescription(metric) : ({ latest: 'Latest observed result in each month.', sum: 'Total of recorded contributions in each month.', cumulative: 'Running total of contributions from January through each month.', average: 'Arithmetic average of results in each month.', weighted_rate: 'Combined numerator divided by combined denominator, shown as a percentage.' })[metric.aggregation]}</p></details>
  </Panel>;
}

function ConnectedWork({metric,relationships,metrics,work,observations,month,leadership}) {
 const relevant=relationships.filter(r=>r.target_metric_id===metric.id && r.effective_from<=month+'-31');
 if(!relevant.length)return null;
 return <section className="kpi-connected-work"><h4>Related efforts and their results</h4><p>These connections show work that may support this outcome. They do not prove that the work caused a change or add these results to the outcome.</p>{relevant.map(r=>{
  const original=metrics.find(m=>m.id===r.source_metric_id);if(!original)return null;
  const related=metricForMonth(original,month), series=progressSeries(original,observations,month);
  const priorities=work.filter(w=>w.priority.kpiIds?.includes(original.id) && new Date(Date.parse(w.week+'T12:00:00Z')+6*86400000).toISOString().slice(0,10)>=r.effective_from && (!r.effective_to || w.week<r.effective_to) && (!leadership || w.roles?.some(role=>['elt','executive'].includes(role))));
  return <details key={r.id}><summary>{related.name} · {r.effective_to&&r.effective_to<=month+'-31'?'Past connection':'Connected effort'} · {priorities.length} weekly priorities</summary><p>{r.rationale}</p><p>Connected from {r.effective_from}{r.effective_to?' through '+r.effective_to:' onward'}. Tracking began {related.startsOn||original.tracking_starts_on}.</p><KpiChart metric={related} series={series}/>{priorities.length?priorities.map((w,i)=><article key={i}><strong>{w.priority.title}</strong><p>{w.person} · Week of {w.week}</p><p>{w.priority.desiredResult}</p>{(w.priority.tasks||[]).map((task,j)=><p key={j}>Action: {task.title} · {task.status||'Planned'}</p>)}</article>):<p>No linked weekly priorities in this connection's active dates.</p>}</details>;
 })}</section>;
}

export default function KpiScorecards({ kind }) {
  const { store, access, canNavigate = () => true } = useWorkspace(), [month, setMonth] = useState(monthNow), [department, setDepartment] = useState(''), [region, setRegion] = useState('');
  const [editor,setEditor] = useState(null);
  const resource = useResource(() => store.scorecards(month), [store, month]);
  const entryAccess = useResource(() => kind !== 'leadership' && access?.metrics && store.context ? store.context() : Promise.resolve({}), [store,kind,access?.metrics]);
  const switchView = apply => { if (canNavigate()) { setEditor(null); apply(); } };
  const leadership = kind === 'leadership', strategic = kind === 'strategic';
  return <><Hero title={leadership ? 'ELT' : strategic ? '2030 Plan Scorecard' : 'Annual Scorecard'}>{leadership ? 'Leadership commitments, supporting work and reported results.' : 'Progress over time, connected to our strategy.'}</Hero>
    <Field label="Reporting month" id="report-month" type="month" value={month} onChange={e => { if (e.target.value) switchView(() => setMonth(e.target.value)); }} />
    <ResourceState resource={resource}>{data => {
      const observations = (data.observations || []).filter(e => !region || e.regionId === region);
      const allMetrics = (data.metrics || []).map(m => region ? {...m, target:null, annualTargets:[], methods:m.methods?.map(v=>({...v,configuration:{...v.configuration,target:null}}))} : m);
      const metrics = allMetrics.map(m => metricForMonth(m,month)).filter(m => m.planned && (!department || m.ownerDepartments?.includes(department)));
      const actionPanel = metric => {
        if (leadership || region || store.workspaceSession?.()?.allowWrites === false) return null;
        const reportingAccess = entryAccess.data;
        const writable = reportingAccess?.metricPermissions?.filter(p => p.metricId === metric.id && p.canWrite).map(p => p.department) || [];
        const canRecord = writable.length > 0 && month <= monthNow();
        const canSetTarget = access?.admin && store.saveAnnualTarget && month >= monthNow();
        const buttonId = type => 'scorecard-' + type + '-' + metric.id;
        const open = type => {
          if (!canNavigate()) return;
          setEditor({metricId:metric.id,type});
          focusContent(type==='progress' ? '#scorecard-progress-form' : '#annual-target-form', { firstField: true });
        };
        const close = type => { setEditor(null); focusContent('#'+buttonId(type)); };
        if (editor?.metricId === metric.id) {
          if (editor.type === 'target' && canSetTarget) return <AnnualTargetForm key={metric.id+month} metric={metric} month={month} reload={resource.reload} close={()=>close('target')} />;
          if (editor.type === 'progress' && canRecord) {
            const lastDate = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 0)).toISOString().slice(0,10);
            const today = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
            const date = month === monthNow() ? today : lastDate;
            const owner = metric.ownerDepartments?.find(department=>writable.includes(department));
            return <MetricForm key={metric.id+month} access={reportingAccess} allowedMetricIds={[metric.id]} scorecard={{month,date,lastDate,department:owner || writable[0],departments:writable}}
              onCancel={()=>close('progress')} onSaved={async()=>{const refreshed=await resource.reload();if(refreshed)close('progress');return refreshed;}} />;
          }
        }
        return (canRecord || canSetTarget) && <div className="workspace-actions">
          {canRecord && <Action primary id={buttonId('progress')} onClick={()=>open('progress')}>Record progress</Action>}
          {canSetTarget && <Action id={buttonId('target')} onClick={()=>open('target')}>{metric.target?'Change target':'Set target'}</Action>}
        </div>;
      };
      return <><div className="workspace-filter"><Field label="Owning department" value={department} onChange={e => switchView(() => setDepartment(e.target.value))}><option value="">All departments</option>{(data.departments || []).map(d => <option key={d}>{d}</option>)}</Field><Field label="Property region" value={region} onChange={e => switchView(() => setRegion(e.target.value))}><option value="">All results</option>{(data.regions || []).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</Field><Action onClick={resource.reload}>Refresh scorecard</Action></div>
        {region && <Notice>Showing results tagged to this region. Organization-wide results are excluded. Organization-wide targets are not used to grade a region.</Notice>}
        {strategic ? (data.strategicMeasures || []).map(s => {
          const goals = (data.annualObjectives || []).filter(a => a.strategic_measure_id === s.id), related = metrics.filter(m => goals.some(a => a.id === m.annualObjectiveId));
          const direct = (data.metrics || []).find(m => m.id === ({ 'strategic-metric-5': 'human-resources-1', 'strategic-metric-6': 'human-resources-12', 'strategic-metric-10': 'finance-1', 'strategic-metric-18': 'resident-services-2' }[s.id] || s.id));
          const annualOutcome = related.find(m => m.id === s.id);
          const outcome = annualOutcome || direct;
          const actual = outcome ? outcome.methods ? progressSeries(outcome, observations, month).at(-1)?.value : calculateResult(outcome, observations.filter(e => e.metricId === outcome.id && e.period === month)) : null;
          return <section className="strategic-outcome" key={s.id}><h2>{s.title}</h2><p>2030 target: {s.target.operator === 'mix' ? '33 / 33 / 33' : s.target.value == null ? 'Benchmark to be defined' : `${({gte:'At least ',gt:'Greater than ',lte:'At most ',lt:'Less than '})[s.target.operator] || ''}${formatKpi(s.target.value, s.target.unit)}${s.target.upper ? ` – ${formatKpi(s.target.upper, s.target.unit)}` : ''}`}</p><p>Reported outcome: {formatKpi(actual, s.target.unit)}</p><div className="kpi-grid">{related.map(m => <KpiCard key={m.id} actions={actionPanel(m)} metric={m} observations={observations} month={month} relationships={data.relationships} allMetrics={allMetrics} workContributions={data.workContributions} />)}</div>{!related.length && <p>No annual KPIs linked yet.</p>}</section>;
        }) : (data.annualObjectives || []).map(goal => { const related = metrics.filter(m => m.annualObjectiveId === goal.id); if (!related.length) return null; return <section key={goal.id}><h2>{goal.title}</h2><p>{goal.year} · {(data.strategicObjectives || []).find(s => s.id === goal.strategic_objective_id)?.title}</p><div className="kpi-grid">{related.map(m => <KpiCard key={m.id} actions={actionPanel(m)} metric={m} observations={observations} month={month} relationships={data.relationships} allMetrics={allMetrics} workContributions={data.workContributions} leadership={leadership} leadershipPriorities={data.leadershipPriorities} />)}</div></section>; })}
        {!metrics.length && <Notice>No KPIs are planned for this selection yet. An administrator can connect KPIs to annual objectives in KPI planning.</Notice>}
        <details><summary>KPIs awaiting annual planning ({(data.metrics || []).filter(m => !m.planned).length})</summary>{(data.metrics || []).filter(m => !m.planned).map(m => <p key={m.id}>{m.name}</p>)}</details>
      </>;
    }}</ResourceState></>;
}
