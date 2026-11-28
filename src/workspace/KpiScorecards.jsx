import { useState } from 'react';
import { calculateResult, formatKpi, progressSeries, progressStatus } from '../features/scorecards/kpiProgress.js';
import { useResource, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, Panel, ResourceState, Status } from './ui.jsx';

export function KpiChart({ metric, series }) {
  const points = series.filter(p => p.value != null), current = series.at(-1)?.value;
  if (!points.length) return <p>No results recorded for this period.</p>;
  const high = Math.max(...points.map(p => p.value), Number(metric.target?.value || 0), 1), low = Math.min(0, ...points.map(p => p.value));
  const y = value => 135 - (value - low) / (high - low) * 110, x = index => 50 + index * 40;
  const width = Math.max(180, series.length * 40 + 60), target = metric.target?.value;
  const numberOnly = metric.visualization === 'number', progress = metric.visualization === 'progress';
  return <div className="kpi-chart">
    {!numberOnly && (progress && target != null && current != null && target > 0 && ['gt', 'gte'].includes(metric.target.operator)
      ? <><progress max={Number(target)} value={Math.max(0, Math.min(current, Number(target)))} aria-label={`${metric.name}: ${formatKpi(current, metric.unit)} of ${formatKpi(target, metric.unit)}`} /><p>{formatKpi(current, metric.unit)} of {formatKpi(target, metric.unit)}</p></>
      : <svg viewBox={`0 0 ${width} 165`} role="img" aria-label={`${metric.name}, monthly ${metric.aggregation === 'cumulative' ? 'cumulative totals' : 'results'}`}>
        <line x1="45" x2={width - 15} y1={y(0)} y2={y(0)} stroke="currentColor" opacity=".3" />
        {target != null && <><line x1="45" x2={width - 15} y1={y(target)} y2={y(target)} stroke="var(--kpi-target, #936328)" strokeDasharray="4 3" /><text x="3" y={y(target) - 4} fontSize="9">Target</text></>}
        <text x="3" y="17" fontSize="9">{formatKpi(high, metric.unit)}</text>
        {series.map((p, i) => <g key={p.period}><text x={x(i)} y="156" textAnchor="middle" fontSize="10">{p.period.slice(5)}</text>{p.value != null && (metric.visualization === 'bar'
          ? <rect x={x(i) - 10} y={Math.min(y(0), y(p.value))} width="20" height={Math.max(1, Math.abs(y(0) - y(p.value)))} fill="currentColor"><title>{p.period}: {formatKpi(p.value, metric.unit)}</title></rect>
          : <><circle cx={x(i)} cy={y(p.value)} r="4" fill="currentColor"><title>{p.period}: {formatKpi(p.value, metric.unit)}</title></circle>{i > 0 && series[i - 1].value != null && <line x1={x(i - 1)} x2={x(i)} y1={y(series[i - 1].value)} y2={y(p.value)} stroke="currentColor" strokeWidth="2" />}</>)}</g>)}
      </svg>)}
    <details><summary>Monthly values</summary><table><thead><tr><th>Month</th><th>Result</th></tr></thead><tbody>{series.map(p => <tr key={p.period}><td>{p.period}</td><td>{formatKpi(p.value, metric.unit)}</td></tr>)}</tbody></table></details>
  </div>;
}
export function KpiCard({ metric, observations, month, leadershipPriorities, leadership = false }) {
  const series = progressSeries(metric, observations, month), value = series.at(-1)?.value;
  const entries = observations.filter(e => e.metricId === metric.id), elt = entries.filter(e => e.leadershipRoles?.some(r => ['elt', 'executive'].includes(r)));
  const work = (leadershipPriorities || []).filter(p => p.priority.kpiIds?.includes(metric.id));
  return <Panel className="kpi-card"><div className="kpi-card-heading"><h3>{metric.name}</h3><Status value={progressStatus(value, metric.target)} /></div>
    <p>{metric.scope === 'enterprise' ? 'Enterprise KPI' : 'Department KPI'} · Owners: {(metric.ownerDepartments || []).join(', ') || 'Not assigned'}</p>
    <strong className="kpi-current">{formatKpi(value, metric.unit)}</strong>
    {metric.target && <p>Target: {{gte: 'At least', gt: 'Greater than', lte: 'At most', lt: 'Less than'}[metric.target.operator]} {formatKpi(metric.target.value, metric.unit)}</p>}
    <KpiChart metric={metric} series={series} />
    {leadership && <div className="leadership-contribution"><h4>ELT contribution</h4><p>{elt.filter(e => e.kind === 'result').length} recorded results · {elt.filter(e => e.kind === 'support').length} supporting updates · {work.length} linked weekly priorities</p><p>The result above includes all departments.</p>{work.map((w, i) => <p key={i}><strong>{w.person}</strong> · {w.week}<br />{w.priority.title}</p>)}</div>}
    <details><summary>{leadership ? 'ELT evidence' : 'Results and supporting work'} ({(leadership ? elt : entries).length})</summary>{(leadership ? elt : entries).map(e => <article key={e.id}><p><strong>{e.kind === 'support' ? 'Supporting work' : formatKpi(e.value, metric.unit)}</strong> · {e.observedOn} · {e.department}</p><p>{e.description}</p><small>{e.contributor}</small></article>)}</details>
    <details><summary>How this KPI is measured</summary><p>{metric.definition || 'Definition needs Admin planning.'}</p><p>{({ latest: 'Latest observed result in each month.', sum: 'Total of recorded contributions in each month.', cumulative: 'Running total of contributions from January through each month.', average: 'Arithmetic average of results in each month.', weighted_rate: 'Combined numerator divided by combined denominator, shown as a percentage.' })[metric.aggregation]}</p></details>
  </Panel>;
}
export default function KpiScorecards({ kind }) {
  const { store } = useWorkspace(), [month, setMonth] = useState(monthNow), [department, setDepartment] = useState(''), [region, setRegion] = useState('');
  const resource = useResource(() => store.scorecards(month), [store, month]);
  const leadership = kind === 'leadership', strategic = kind === 'strategic';
  return <><Hero title={leadership ? 'ELT contributions to goals' : strategic ? '2030 Plan Scorecard' : 'Annual Scorecard'}>{leadership ? 'Leadership commitments, supporting work and reported results.' : 'Progress over time, connected to our strategy.'}</Hero>
    <Field label="Reporting month" id="report-month" type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value); }} />
    <ResourceState resource={resource}>{data => {
      const observations = (data.observations || []).filter(e => !region || e.regionId === region);
      const metrics = (data.metrics || []).map(m => region ? {...m, target: null} : m).filter(m => m.planned && (!department || m.ownerDepartments?.includes(department)));
      return <><div className="workspace-filter"><Field label="Owning department" value={department} onChange={e => setDepartment(e.target.value)}><option value="">All departments</option>{(data.departments || []).map(d => <option key={d}>{d}</option>)}</Field><Field label="Property region" value={region} onChange={e => setRegion(e.target.value)}><option value="">All results</option>{(data.regions || []).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</Field><Action onClick={resource.reload}>Refresh scorecard</Action></div>
        {region && <Notice>Showing results tagged to this region. Organization-wide results are excluded. Organization-wide targets are not used to grade a region.</Notice>}
        {strategic ? (data.strategicMeasures || []).map(s => {
          const goals = (data.annualObjectives || []).filter(a => a.strategic_measure_id === s.id), related = metrics.filter(m => goals.some(a => a.id === m.annualObjectiveId));
          const direct = (data.metrics || []).find(m => m.id === ({ 'strategic-metric-5': 'human-resources-1', 'strategic-metric-6': 'human-resources-12', 'strategic-metric-10': 'finance-1', 'strategic-metric-18': 'resident-services-2' }[s.id] || s.id));
          const actual = direct ? calculateResult(direct, observations.filter(e => e.metricId === direct.id && e.period === month)) : null;
          return <section className="strategic-outcome" key={s.id}><h2>{s.title}</h2><p>2030 target: {s.target.operator === 'mix' ? '33 / 33 / 33' : s.target.value == null ? 'Benchmark to be defined' : `${({gte:'At least ',gt:'Greater than ',lte:'At most ',lt:'Less than '})[s.target.operator] || ''}${formatKpi(s.target.value, s.target.unit)}${s.target.upper ? ` – ${formatKpi(s.target.upper, s.target.unit)}` : ''}`}</p><p>Reported outcome: {formatKpi(actual, s.target.unit)}</p><div className="kpi-grid">{related.map(m => <KpiCard key={m.id} metric={m} observations={observations} month={month} />)}</div>{!related.length && <p>No annual KPIs linked yet.</p>}</section>;
        }) : (data.annualObjectives || []).map(goal => { const related = metrics.filter(m => m.annualObjectiveId === goal.id); if (!related.length) return null; return <section key={goal.id}><h2>{goal.title}</h2><p>{goal.year} · {(data.strategicObjectives || []).find(s => s.id === goal.strategic_objective_id)?.title}</p><div className="kpi-grid">{related.map(m => <KpiCard key={m.id} metric={m} observations={observations} month={month} leadership={leadership} leadershipPriorities={data.leadershipPriorities} />)}</div></section>; })}
        {!metrics.length && <Notice>No KPIs are planned for this selection yet. An administrator can connect KPIs to annual objectives in KPI planning.</Notice>}
        <details><summary>KPIs awaiting annual planning ({(data.metrics || []).filter(m => !m.planned).length})</summary>{(data.metrics || []).filter(m => !m.planned).map(m => <p key={m.id}>{m.name}</p>)}</details>
      </>;
    }}</ResourceState></>;
}
