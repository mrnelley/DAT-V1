import { metricRange, groupRange, metricOnDate } from '../features/scorecards/reportingRange.js';
import { ButtonBase, Dialog, DialogTitle, DialogContent, Drawer, IconButton, SvgIcon } from '@mui/material';
import { additionalAnnualMeasures, assessmentTarget, goalLabels, scorecardGroups, scorecardMetrics } from '../features/scorecards/scorecardGroups.js';
import { focusContent } from './focus.js';
import { MetricForm } from './MetricEntry.jsx';
import AnnualTargetForm from './AnnualTargetForm.jsx';
import { metricForMonth, methodDescription } from '../features/scorecards/kpiMethods.js';
import { useState } from 'react';
import { formatKpi, progressSeries, progressStatus } from '../features/scorecards/kpiProgress.js';
import { useResource, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, ResourceState, Status, Help, statusLabels } from './ui.jsx';
const FilterListIcon=()=> <SvgIcon><path d="M3 6h18v2H3zm3 5h12v2H6zm4 5h4v2h-4z"/></SvgIcon>;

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
        {series.map((p,i)=>{const t=p.state==='not_started' ? null : p.methodId ? p.target?.value : target;return t==null?null:<line key={(p.id || p.period)+'target'} x1={x(i)-20} x2={x(i)+20} y1={y(t)} y2={y(t)} stroke="var(--kpi-target, #936328)" strokeDasharray="4 3"><title>Target for {p.period}: {formatKpi(t,p.unit||metric.unit)}</title></line>;})}
        <text x="3" y="17" fontSize="9">{formatKpi(high, metric.unit)}</text>
        {series.map((p, i) => <g key={p.id || p.period}><text x={x(i)} y="156" textAnchor="middle" fontSize="10">{p.label || p.period.slice(5)}</text>{p.value != null && (metric.visualization === 'bar'
          ? <rect x={x(i) - 10} y={Math.min(y(0), y(p.value))} width="20" height={Math.max(1, Math.abs(y(0) - y(p.value)))} fill="currentColor"><title>{p.period}: {formatKpi(p.value, metric.unit)}</title></rect>
          : <><circle cx={x(i)} cy={y(p.value)} r="4" fill="currentColor"><title>{p.period}: {formatKpi(p.value, metric.unit)}</title></circle>{i > 0 && series[i - 1].value != null && series[i - 1].methodId === p.methodId && <line x1={x(i - 1)} x2={x(i)} y1={y(series[i - 1].value)} y2={y(p.value)} stroke="currentColor" strokeWidth="2" />}</>)}</g>)}
      </svg>)}
    <details><summary>{series[0]?.period.length>7?'Values by date':'Monthly values'}</summary><table><thead><tr><th>{series[0]?.period.length>7?'Date':'Month'}</th><th>Result</th><th>Last updated</th><th>Rules</th><th>Target</th></tr></thead><tbody>{series.map(p => <tr key={p.period}><td>{p.period}</td><td>{p.state === "not_started" ? "Not tracking yet" : formatKpi(p.value, p.unit || metric.unit)}</td><td>{p.baseline ? "Opening balance" : p.observedOn || "—"}{p.carried ? " · latest available" : ""}</td><td>{p.version ? "Version " + p.version : "—"}</td><td>{p.target?.value == null ? "—" : formatKpi(p.target.value,p.unit||metric.unit)}</td></tr>)}</tbody></table></details>
  </div>;
}
export function KpiDetails({ metric, observations, month, leadershipPriorities, leadership = false, relationships = [], allMetrics = [], workContributions = [], actions, showOwnership, goal, strategy, dateRange, actionEvents=[] }) {
  const range = dateRange ? metricRange(metric,observations,dateRange.start,dateRange.end) : null;
  const series = range?.series || progressSeries(metric, observations, month), value = series.at(-1)?.value;
  const entries = observations.filter(e => e.metricId === metric.id && (!dateRange || e.observedOn>=dateRange.start && e.observedOn<=dateRange.end)), elt = entries.filter(e => e.leadershipRoles?.some(r => ['elt', 'executive'].includes(r)));
  const directWork = workContributions.filter(p=>p.priority.kpiIds?.includes(metric.id) && (!leadership || p.roles?.some(r=>['elt','executive'].includes(r))));
  const work = (leadershipPriorities || []).filter(p => p.priority.kpiIds?.includes(metric.id));
  return <section className="kpi-detail"><Status value={progressStatus(series.at(-1)?.baseline ? null : value, assessmentTarget(metric))} />
    {showOwnership && <p>{metric.scope === 'enterprise' ? 'Enterprise KPI' : 'Department KPI'} · Owners: {(metric.ownerDepartments || []).join(', ') || 'Not assigned'}</p>}
    {goal && <p>Annual goal: {goal.title}{strategy && <> · {strategy.title}</>}</p>}
    <strong className="kpi-current">{formatKpi(value, metric.unit)}</strong>
    {series.at(-1)?.baseline ? <p>{metric.baseline?.label || "Opening balance"} · {metric.baseline?.date}. No reported update yet.</p> : series.at(-1)?.observedOn && <p>Last reported {series.at(-1).observedOn}{series.at(-1).carried ? ' · latest available update' : ''}</p>}
    {metric.baseline && value!=null && !series.at(-1)?.baseline && <p>{value<=metric.baseline.value ? 'Reduction' : 'Increase'} from {formatKpi(metric.baseline.value,metric.unit)} opening balance: {formatKpi(Math.abs(metric.baseline.value-value),metric.unit)}.</p>}
    {metric.target?.value != null && <p>Target: {{gte: 'At least', gt: 'Greater than', lte: 'At most', lt: 'Less than'}[metric.target.operator]} {formatKpi(metric.target.value, metric.unit)}</p>}
    {goalLabels[metric.goalStatus] && <p><strong>{goalLabels[metric.goalStatus]}</strong></p>}
    {metric.goalNote && <p>{metric.goalNote}</p>}
    {dateRange && <><p>As of {dateRange.end}</p><SignalHistory history={range.history.map(p=>({...p,date:p.period}))} /></>}
    {actions}
    {dateRange && actionEvents.filter(event=>directWork.some(w=>w.userId===event.record.user_id && w.week===event.record.week && w.priority.id===event.record.priority_id)).map((event,index)=><article className="detail-section" key={event.date+index}><strong>{event.person}</strong><p>{event.date.slice(0,10)} · {event.record.status.replaceAll('_',' ')}</p><p>{event.record.note}</p></article>)}
    <details><summary>{dateRange?'Trend over this period':'Trend and monthly results'}</summary><KpiChart metric={metric} series={series} /></details>
    {leadership && <div className="leadership-contribution"><h4>ELT activity</h4><p>{elt.filter(e => e.kind === 'result').length} recorded results · {elt.filter(e => e.kind === 'support').length} supporting updates · {work.length} linked weekly priorities</p><p>The result above includes all departments.</p>{work.map((w, i) => <p key={i}><strong>{w.person}</strong> · {w.week}<br />{w.priority.title}</p>)}</div>}
    <details><summary>{leadership ? 'ELT evidence' : 'Results and supporting work'} ({(leadership ? elt : entries).length})</summary>{(leadership ? elt : entries).map(e => <article key={e.id}><p><strong>{e.kind === 'support' ? 'Supporting work' : formatKpi(e.value, metric.unit)}</strong> · {e.observedOn} · {e.department}</p><p>{e.description}</p>{e.inputValues && Object.keys(e.inputValues).length > 0 && <dl>{(metric.methods?.find(v=>v.id===e.methodVersionId)?.configuration.components || metric.components || []).map(c=><div key={c.key}><dt>{c.label} · {c.weight}% weight</dt><dd>{formatKpi(e.inputValues[c.key],"percent")}</dd></div>)}</dl>}<small>{e.contributor}</small></article>)}</details>
    {!!directWork.length && <details><summary>Weekly priorities and action plans ({directWork.length})</summary>{directWork.map((w,i)=><article key={i}><strong>{w.priority.title}</strong><p>{w.person} · Week of {w.week}</p><p>{w.priority.desiredResult}</p>{(w.priority.tasks||[]).map((task,j)=><p key={j}>Action: {task.title} · {task.status||'Planned'}</p>)}</article>)}</details>}
    {!!relationships.length && <ConnectedWork metric={metric} relationships={relationships} metrics={allMetrics} work={workContributions} observations={observations} month={month} leadership={leadership}/>}
    <details><summary>How this KPI is measured</summary>{metric.method && <p>Tracking since {metric.startsOn}. Rules version {metric.method.version}, effective {metric.method.effective_from}. {metric.sourceNote}</p>}<p>{metric.definition || 'Definition needs Admin planning.'}</p><p>{metric.method ? methodDescription(metric) : ({ latest: 'Latest observed result in each month.', sum: 'Total of recorded contributions in each month.', cumulative: 'Running total of contributions from January through each month.', average: 'Arithmetic average of results in each month.', weighted_rate: 'Combined numerator divided by combined denominator, shown as a percentage.' })[metric.aggregation]}</p></details>
  </section>;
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
  const { store, access, canNavigate = () => true } = useWorkspace(), [month, setMonth] = useState(() => kind === 'annual' && monthNow() < '2027-01' ? '2027-01' : monthNow()), [department, setDepartment] = useState(''), [region, setRegion] = useState('');
  const [editor,setEditor] = useState(null), [detail,setDetail] = useState(null);
  const [scope,setScope] = useState('enterprise'), [search,setSearch]=useState(''), [filtersOpen,setFiltersOpen]=useState(false);
  const [startDate,setStartDate]=useState(()=>month.slice(0,4)+'-01-01'), [endDate,setEndDate]=useState(()=>new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10));
  const ranged=kind==='annual';
  const dateRange=ranged?{start:startDate,end:endDate}:null;
  const resource = useResource(() => ranged && store.scorecardRange ? store.scorecardRange(startDate,endDate) : store.scorecards(month), [store, month, startDate, endDate]);
  const entryAccess = useResource(() => kind !== 'leadership' && access?.metrics && store.context ? store.context() : Promise.resolve({}), [store,kind,access?.metrics]);
  const switchView = apply => { if (canNavigate()) { setEditor(null); setDetail(null); apply(); } };
  const leadership = kind === 'leadership', strategic = kind === 'strategic';
  const title = leadership ? 'ELT' : strategic ? '2030 Plan Scorecard' : 'Annual Scorecard';
  return <ResourceState resource={resource}>{data => {
      const observations = (data.observations || []).filter(e => !region || e.regionId === region);
      const allMetrics = ranged ? (data.metrics || []).map(m=>metricOnDate(region ? {...m,target:null,annualTargets:[],methods:m.methods?.map(v=>({...v,configuration:{...v.configuration,target:null,baseline:null}})),baseline:null,baselines:[]} : m,endDate)) : scorecardMetrics(data, month);
      const visibleMetrics = allMetrics.filter(metric => (!department || metric.ownerDepartments?.includes(department)) &&
        (strategic || leadership || Number(month.slice(0,4)) < 2027 || !scope || (department ? metric.departmentScopes?.[department] || metric.scope : metric.scope) === scope));
      const rawGroups = scorecardGroups({ kind, data, metrics: visibleMetrics, observations, month, region });
      const groups = ranged ? rawGroups.map(group=>{const items=group.items.map(item=>metricRange(item.metric,observations,startDate,endDate));return {...group,items,...groupRange(items,observations,startDate,endDate)};}) : rawGroups;
      const query=search.trim().toLowerCase();
      const matches=(item,groupName='')=>!query || [item.metric.name,...(item.related || []).map(m=>m.name),...(item.metric.ownerDepartments || []),groupName].join(' ').toLowerCase().includes(query);
      const additional = !strategic && !leadership ? additionalAnnualMeasures(visibleMetrics, observations, month).map(item=>ranged?metricRange(item.metric,observations,startDate,endDate):item) : [];
      const group = groups.find(group => group.id === detail?.groupId);
      const item = (group?.items || additional).find(item => (item.id || item.metric.id) === detail?.itemId);
      const linked = item?.related?.find(metric => metric.id === detail?.linkedId);
      const open = (groupId, itemId, linkedId) => {
        if (!canNavigate()) return;
        setEditor(null);
        setDetail({groupId,itemId,linkedId});
        if (detail) focusContent('#scorecard-detail-title');
      };
      const closeDrawer = () => switchView(() => {});
      const actionPanel = metric => {
        if (leadership || region || store.workspaceSession?.()?.allowWrites === false) return null;
        const reportingAccess = entryAccess.data;
        const writable = reportingAccess?.metricPermissions?.filter(p => p.metricId === metric.id && p.canWrite).map(p => p.department) || [];
        const canRecord = writable.length > 0;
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
            const date = ranged ? endDate : month === monthNow() ? today : month > monthNow() ? month+'-01' : lastDate;
            const owner = metric.ownerDepartments?.find(department=>writable.includes(department));
            return <MetricForm key={metric.id+month} access={reportingAccess} allowedMetricIds={[metric.id]} scorecard={{month,date,lastDate,dateRange,department:owner || writable[0],departments:writable}}
              onCancel={()=>close('progress')} onSaved={async()=>{const refreshed=await resource.reload();if(refreshed)close('progress');return refreshed;}} />;
          }
        }
        return (canRecord || canSetTarget) && <div className="workspace-actions">
          {canRecord && <Action primary id={buttonId('progress')} onClick={()=>open('progress')}>Record progress</Action>}
          {canSetTarget && <Action id={buttonId('target')} onClick={()=>open('target')}>{metric.target?'Change target':'Set target'}</Action>}
        </div>;
      };
      const metricDetails = metric => {
        const goal = (data.annualObjectives || []).find(goal => goal.id === metric.annualObjectiveId);
        const strategy = (data.strategicObjectives || []).find(objective => objective.id === goal?.strategic_objective_id);
        return <KpiDetails key={metric.id} metric={department ? {...metric,scope:metric.departmentScopes?.[department] || metric.scope} : metric} observations={observations} month={month} dateRange={dateRange} actionEvents={data.actionEvents} goal={goal} strategy={strategy}
          leadership={leadership} leadershipPriorities={data.leadershipPriorities} showOwnership={!strategic}
          relationships={data.relationships} allMetrics={allMetrics} workContributions={data.workContributions}
          actions={metric.planned ? actionPanel(metric) : null} />;
      };
      const back = () => {
        if (linked) open(detail.groupId, detail.itemId);
        else if (group) open(group.id);
        else closeDrawer();
      };
      return <>
        <Hero title={title} aside={<div className="hero-meta">
          <div className="report-date-range">{ranged ? <><Field label="From" type="date" inputProps={{min:'2026-01-01',max:'2100-12-31'}} value={startDate} onChange={e=>{const date=e.target.value;if(date.length===10 && date>='2026-01-01')switchView(()=>{setStartDate(date);if(date>endDate){setEndDate(date);setMonth(date.slice(0,7));}});}}/><Field label="Through" type="date" inputProps={{min:'2026-01-01',max:'2100-12-31'}} value={endDate} onChange={e=>{const date=e.target.value;if(date.length===10 && date>='2026-01-01')switchView(()=>{setEndDate(date);setMonth(date.slice(0,7));if(date<startDate)setStartDate(date);});}}/></> : <Field label="Reporting month" id="report-month" type="month" value={month} onChange={event=>{if(event.target.value)switchView(()=>setMonth(event.target.value));}}/>}</div>
          <nav className="health-signals" aria-label="Scorecard performance signals">{groups.map(group => (
            <IconButton key={group.id} className={'health-signal '+group.status} aria-label={group.name+': '+statusLabels[group.status]}
              title={group.name+': '+statusLabels[group.status]} onClick={() => open(group.id)}><span className="dot" /></IconButton>
          ))}</nav>
        </div>}>{strategic ? 'Long-term outcomes' : leadership ? 'Leadership priorities and results' : 'Annual results by domain'}</Hero>
        <div className="legend" aria-label="Signal legend">{['good','watch','risk','pending'].map(status => (
          <span key={status} className={'legend-item '+status}><span className="dot" />{statusLabels[status]}</span>
        ))}</div>
        <div className="scorecard-search"><Field label="Find a KPI or domain" type="search" value={search} onChange={e=>setSearch(e.target.value)}/>{ranged && <IconButton aria-label="Filter scorecard" title="Filter scorecard" onClick={()=>setFiltersOpen(true)}><FilterListIcon/></IconButton>}<Help label="Reading scorecard signals">{ranged ? 'The main signal is the position at the end of your date range. Needed attention preserves earlier trouble, even after recovery. History is reconstructed from dated results and their measurement rules. Search does not change a domain’s overall signal.' : 'The 2030 view covers the entire enterprise and portfolio. Open a card for its results and supporting work.'}</Help></div>
        <Dialog open={filtersOpen && ranged} onClose={()=>setFiltersOpen(false)} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}}><DialogTitle>Filter annual scorecard</DialogTitle><DialogContent><div className="workspace-form">
          <Field label="Reporting team" value={department} onChange={e=>switchView(()=>setDepartment(e.target.value))}><option value="">All teams</option>{(data.departments || []).map(name=><option key={name}>{name}</option>)}</Field>
          <Field label="KPI scope" name="scorecardScope" value={scope} onChange={e=>switchView(()=>setScope(e.target.value))}><option value="enterprise">Enterprise KPIs</option><option value="department">Department KPIs</option><option value="">All KPIs</option></Field>
          <Field label="Property region" value={region} onChange={e=>switchView(()=>setRegion(e.target.value))}><option value="">All results</option>{(data.regions || []).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Field>
          <div className="workspace-actions"><Action onClick={()=>switchView(()=>{setDepartment('');setRegion('');setScope('enterprise');})}>Reset filters</Action><Action primary onClick={()=>setFiltersOpen(false)}>Done</Action></div>
        </div></DialogContent></Dialog>
        {region && <Notice>Showing reported results for this region.</Notice>}
        <div className={strategic ? 'cards' : 'cards annual'}>
          {groups.filter(group=>!query || group.items.some(item=>matches(item,group.name))).map(group => {
            const items = group.items.filter(item=>matches(item,group.name));
            return <article className="card scorecard-group" key={group.id}>
              <ButtonBase className="card-head" onClick={() => open(group.id)} aria-haspopup="dialog">
                <span className="group-title"><h3>{group.name}</h3></span>
                <span className={'scorecard-status '+group.status}><span className="dot" />{statusLabels[group.status]}</span>
              </ButtonBase>
              {group.neededAttention && <p className="period-attention">Needed attention during this period</p>}
              <div className="metrics">
                {items.map(item => <MeasureRow key={item.id || item.metric.id} item={item} select={() => open(group.id,item.id || item.metric.id)} />)}
                {group.priorities && <p>{group.priorities.filter(({priority})=>priority.status==='good').length} of {group.priorities.length} submitted priorities on track</p>}
                {!items.length && !group.priorities && <p>No measures for this selection.</p>}
              </div>
            </article>;
          })}
        </div>
        {additional.length > 0 && <details className="card learn-card"><summary>Other linked annual KPIs ({additional.length})</summary>
          {additional.filter(item=>matches(item)).map(item => <MeasureRow key={item.metric.id} item={item} select={() => open(null,item.metric.id)} />)}
        </details>}
        {!allMetrics.some(metric=>metric.planned) && !strategic && <Notice>No KPIs are planned for this selection yet. An administrator can connect them in KPI planning.</Notice>}
        <Drawer anchor="right" open={!!detail} onClose={closeDrawer}
          PaperProps={{ className:'scorecard-drawer react-workspace', sx:{width:{xs:'100%',sm:660},minHeight:0,maxWidth:'100%',background:'var(--hdc-canvas)'}, role:'dialog', 'aria-labelledby':'scorecard-detail-title' }}>
          <div className="drawer-top">
            {item && (group || linked) ? <Action onClick={back}>Back</Action> : <span>{ranged ? startDate+' – '+endDate : month}</span>}
            <Action onClick={closeDrawer} aria-label="Close details">Close</Action>
          </div>
          <div className="drawer-body">
            <h2 id="scorecard-detail-title" tabIndex={-1}>{linked?.name || item?.metric.name || group?.name}</h2>
            {linked ? metricDetails(linked) : item?.outcome ? <>
              <Status value={item.status} />
              <p>{formatKpi(item.reading?.value,item.metric.unit)}</p>
              <p>2030 target {targetLabel(item.outcome.target)}</p>
              <KpiChart metric={{...item.metric,target:typeof item.metric.target?.value === 'number' ? item.metric.target : null}} series={item.series} />
              {item.source && <details><summary>Results and supporting work</summary>{metricDetails(item.source)}</details>}
              <section className="detail-section"><h3>Linked annual goals and KPIs</h3>
                {item.related.map(metric => <ButtonBase className="linked" key={metric.id} onClick={() => open(group.id,item.id,metric.id)}>
                  <span><strong>{metric.name}</strong>{(data.annualObjectives || []).find(goal => goal.id === metric.annualObjectiveId)?.title}</span><span aria-hidden="true">›</span>
                </ButtonBase>)}
                {!item.related.length && <p>No annual KPIs linked yet.</p>}
              </section>
            </> : item ? metricDetails(item.metric) : group ? <>
              <Status value={group.status} />
              {ranged && <SignalHistory history={group.history}/>}
              {group.items.map(item => (
                <MeasureRow key={item.id || item.metric.id} item={item} select={() => open(group.id,item.id || item.metric.id)} />
              ))}
              {group.priorities && <PriorityRecords items={group.priorities} />}
            </> : null}
          </div>
        </Drawer>
      </>;
    }}</ResourceState>;
}

export function MeasureRow({item,select}) {
  const {metric,reading,status,series} = item;
  const points = series.filter(point => point.value != null);
  const max = Math.max(1, ...points.map(point => Math.abs(point.value)));
  const value = reading?.value == null ? 'Not reported' : formatKpi(reading.value,metric.unit);
  return <ButtonBase className={'metric scorecard-measure '+status} data-measure={item.id || metric.id} onClick={select} aria-haspopup="dialog">
    <span className="metric-name"><span className="dot" aria-label={statusLabels[status]} role="img" />{metric.name}</span>
    <span className="metric-value"><strong className="kpi-current">{value}</strong>{reading?.baseline && <small>Opening balance</small>}{goalLabels[metric.goalStatus] && <small>{goalLabels[metric.goalStatus]}</small>}{item.neededAttention && <small>Needed attention in this period</small>}</span>
    {points.length > 1 && metric.visualization !== 'number' && <span className="scorecard-mini-trend" aria-hidden="true">
      {series.map(point => <span key={point.id || point.period} style={{'--bar-height':point.value == null ? '0%' : Math.max(7,Math.abs(point.value)/max*100)+'%'}} />)}
    </span>}
  </ButtonBase>;
}

function targetLabel(target) {
  if (!target) return 'unavailable';
  if (target.operator === 'mix') return '33 / 33 / 33';
  if (target.operator === 'benchmark') return 'above the national average';
  const comparison = {gte:'at least ',gt:'greater than ',lte:'at most ',lt:'less than '}[target.operator] || '';
  return comparison + formatKpi(target.value,target.unit) + (target.upper ? ' to ' + formatKpi(target.upper,target.unit) : '');
}

function PriorityRecords({items}) {
  if (!items.length) return <p>No submitted enterprise priorities for this period.</p>;
  return items.map(({priority,person,week}) => <section className="detail-section" key={priority.id}>
    <h3>{priority.title}</h3><Status value={priority.status || 'pending'} /><p>{person} · Week of {week}</p>
    <p>{priority.desiredResult}</p>{(priority.tasks || []).map(task => <p key={task.id}>{task.title}</p>)}
  </section>);
}

function SignalHistory({history=[]}) {
  return <section className="signal-history"><h3>Signals over this period <Help label="Signal history">Dated results determine these signals. Missing results remain unassessed. A correction can change reconstructed history; the original entry stays in the audit record.</Help></h3>{history.map((point,index)=><article key={point.date+index}><strong>{point.date}</strong> <Status value={point.status}/>{point.attentionCount!=null && <p>{point.attentionCount} KPIs needed attention{point.unknownCount ? ` · ${point.unknownCount} unassessed` : ''}</p>}{point.value!=null && <p>{formatKpi(point.value,point.unit)}</p>}</article>)}</section>;
}
